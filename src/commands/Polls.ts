import {
    ActionRowBuilder,
    ButtonBuilder,
    type ButtonInteraction,
    ButtonStyle,
    ChannelType,
    type ChatInputCommandInteraction,
    ContainerBuilder,
    type Message,
    MessageFlags,
    ModalBuilder,
    type MessageReaction,
    type ModalSubmitInteraction,
    type PartialMessageReaction,
    type PartialUser,
    PermissionFlagsBits,
    type SendableChannels,
    SeparatorBuilder,
    SlashCommandBuilder,
    StringSelectMenuBuilder,
    type StringSelectMenuInteraction,
    TextInputBuilder,
    TextInputStyle,
    type User,
} from "discord.js";
import { DEFAULT_EMBED_COLOR } from "../constants.ts";
import type { SlashCommand } from "../types.d.ts";
import { db, pollSettings, polls, pollVotes } from "../db/index.ts";
import { and, count, eq } from "drizzle-orm";

const command: SlashCommand = {
    data: new SlashCommandBuilder()
        .setName("poll")
        .setDescription("Create a poll in the Discord channel")
        .addSubcommand((subcommand) =>
            subcommand
                .setName("create")
                .setDescription("Open the poll editor to build and post a poll"),
        )
        .addSubcommand((subcommand) =>
            subcommand
                .setName("delete")
                .setDescription("Delete a poll in the Discord channel (needs Manage Messages)")
                .addStringOption((option) =>
                    option
                        .setName("message_id")
                        .setDescription("ID of the poll message (right-click it > Copy Message ID)")
                        .setRequired(true),
                ),
        )
        .addSubcommand((subcommand) =>
            subcommand
                .setName("set")
                .setDescription("Admin only, Set polls to specific channels")
                .addChannelOption((option) =>
                    option
                        .setName("channel")
                        .setDescription("Channel that polls will be sent to")
                        .addChannelTypes(ChannelType.GuildText, ChannelType.GuildAnnouncement)
                        .setRequired(true),
                ),
        ),

    async execute(interaction: ChatInputCommandInteraction) {
        if (!interaction.inGuild()) {
            return interaction.reply({
                content: "This command only works in a server.",
                flags: MessageFlags.Ephemeral,
            });
        }

        const subcommand = interaction.options.getSubcommand();

        if (subcommand === "create") {
            return createPoll(interaction);
        } else if (subcommand === "delete") {
            return deletePoll(interaction);
        } else if (subcommand === "set") {
            return setPollChannel(interaction);
        }
    },
    /* We still need to create functions that use the pollEditor class to create a ContainerBuilder for user interaction
setPollChannel should be set to admin only
*/
};

// Limits set
const MAX_QUESTION_LENGTH = 300;
const MAX_ANSWER_LENGTH = 55;
const MAX_ANSWERS = 10;

const EDITOR_TIMEOUT_MS = 600_000; // 10 minutes
const MODAL_TIMEOUT_MS = 300_000; // 5 minutes

interface PollDraft {
    question: string;
    answers: string[];
    allowMultiselect: boolean;
    anonymous: boolean;
}

type PostPoll = (draft: PollDraft) => Promise<string>;

/* The interactive poll editor, built the same way as the credit calculator form
A container is rendered and will take the inputs of the user to perform the user's prefered task
 */
class pollEditor {
    private interaction: ChatInputCommandInteraction;
    private onPost: PostPoll;
    private draft: PollDraft = {
        question: "",
        answers: [],
        allowMultiselect: false,
        anonymous: false,
    };
    // Shown at the bottom of the editor after a failed post, cleared on the next change
    private errorText: string | null = null;

    constructor(interaction: ChatInputCommandInteraction, onPost: PostPoll) {
        this.interaction = interaction;
        this.onPost = onPost;
    }

    async start(): Promise<void> {
        // Ephemeral so only the person making the poll sees the editor
        await this.interaction.reply({
            components: [this.buildContainer()],
            flags: MessageFlags.IsComponentsV2 | MessageFlags.Ephemeral,
        });

        const message = await this.interaction.fetchReply();
        this.handleInteractions(message);
    }

    private id(action: string): string {
        return `poll;${this.interaction.id};${action}`;
    }

    private isReady(): boolean {
        return this.draft.question.length > 0 && this.draft.answers.length >= 2;
    }

    private buildContainer(): ContainerBuilder {
        const { question, answers, allowMultiselect, anonymous } = this.draft;

        const container = new ContainerBuilder()
            .setAccentColor(DEFAULT_EMBED_COLOR)
            .addTextDisplayComponents((text) => text.setContent("# Poll Editor"));

        // Question
        container.addSectionComponents((section) =>
            section
                .addTextDisplayComponents((text) =>
                    text.setContent(`**Question**\n${question || "*Not set yet*"}`),
                )
                .setButtonAccessory(
                    new ButtonBuilder()
                        .setCustomId(this.id("question"))
                        .setLabel(question ? "Edit" : "Set question")
                        .setStyle(ButtonStyle.Secondary),
                ),
        );
        container.addSeparatorComponents(new SeparatorBuilder());

        // Answers
        const answerList =
            answers.length > 0
                ? answers.map((answer, i) => `${i + 1}. ${answer}`).join("\n")
                : "*Add at least 2 answers*";
        container.addTextDisplayComponents((text) =>
            text.setContent(`**Answers (${answers.length}/${MAX_ANSWERS})**\n${answerList}`),
        );

        const answerButtons = new ActionRowBuilder<ButtonBuilder>().addComponents(
            new ButtonBuilder()
                .setCustomId(this.id("add"))
                .setLabel("Add answer")
                .setStyle(ButtonStyle.Primary)
                .setDisabled(answers.length >= MAX_ANSWERS),
        );
        container.addActionRowComponents(answerButtons);

        if (answers.length > 0) {
            const removeSelect = new StringSelectMenuBuilder()
                .setCustomId(this.id("remove"))
                .setPlaceholder("Remove an answer")
                .addOptions(
                    answers.map((answer, i) => ({
                        label: answer,
                        value: i.toString(),
                    })),
                );
            container.addActionRowComponents(
                new ActionRowBuilder<StringSelectMenuBuilder>().addComponents(removeSelect),
            );
        }
        container.addSeparatorComponents(new SeparatorBuilder());

        // Multiselect toggle
        container.addSectionComponents((section) =>
            section
                .addTextDisplayComponents((text) =>
                    text.setContent(
                        `**Multiple answers**\n${allowMultiselect ? "People can select more than one answer" : "People select one answer"}`,
                    ),
                )
                .setButtonAccessory(
                    new ButtonBuilder()
                        .setCustomId(this.id("multiselect"))
                        .setLabel(allowMultiselect ? "On" : "Off")
                        .setStyle(allowMultiselect ? ButtonStyle.Success : ButtonStyle.Secondary),
                ),
        );
        container.addSeparatorComponents(new SeparatorBuilder());

        container.addSectionComponents((section) =>
            section
                .addTextDisplayComponents((text) =>
                    text.setContent(
                        `**Anonymous**\n${anonymous ? "Votes are hidden" : "Anyone can see who voted"}`,
                    ),
                )
                .setButtonAccessory(
                    new ButtonBuilder()
                        .setCustomId(this.id("anonymous"))
                        .setLabel(anonymous ? "Yes" : "No")
                        .setStyle(anonymous ? ButtonStyle.Success : ButtonStyle.Secondary),
                ),
        );
        container.addSeparatorComponents(new SeparatorBuilder());

        if (this.errorText) {
            container.addTextDisplayComponents((text) => text.setContent(`⚠️ ${this.errorText}`));
        }

        container.addActionRowComponents(
            new ActionRowBuilder<ButtonBuilder>().addComponents(
                new ButtonBuilder()
                    .setCustomId(this.id("post"))
                    .setLabel("Post poll")
                    .setStyle(ButtonStyle.Success)
                    .setDisabled(!this.isReady()),
                new ButtonBuilder()
                    .setCustomId(this.id("cancel"))
                    .setLabel("Cancel")
                    .setStyle(ButtonStyle.Danger),
            ),
        );

        return container;
    }

    private buildFinalContainer(content: string): ContainerBuilder {
        return new ContainerBuilder()
            .setAccentColor(DEFAULT_EMBED_COLOR)
            .addTextDisplayComponents((text) => text.setContent(content));
    }

    private handleInteractions(message: Message): void {
        const collector = message.createMessageComponentCollector({
            filter: (i) => i.user.id === this.interaction.user.id,
            time: EDITOR_TIMEOUT_MS,
        });

        collector.on("collect", async (i) => {
            const action = i.customId.split(";")[2];

            if (i.isStringSelectMenu()) {
                this.errorText = null;
                if (action === "remove") {
                    this.draft.answers.splice(Number(i.values[0]), 1);
                }
                await i.update({ components: [this.buildContainer()] });
                return;
            }

            if (!i.isButton()) return;

            switch (action) {
                case "question":
                    await this.askForText(
                        i,
                        "Poll question",
                        MAX_QUESTION_LENGTH,
                        this.draft.question,
                        (value) => {
                            this.draft.question = value;
                        },
                    );
                    break;

                case "add":
                    await this.askForText(i, "New answer", MAX_ANSWER_LENGTH, "", (value) => {
                        if (this.draft.answers.length < MAX_ANSWERS) this.draft.answers.push(value);
                    });
                    break;

                case "multiselect":
                    this.errorText = null;
                    this.draft.allowMultiselect = !this.draft.allowMultiselect;
                    await i.update({ components: [this.buildContainer()] });
                    break;

                case "anonymous":
                    this.errorText = null;
                    this.draft.anonymous = !this.draft.anonymous;
                    await i.update({ components: [this.buildContainer()] });
                    break;

                case "post":
                    await i.deferUpdate();
                    try {
                        const url = await this.onPost(this.draft);
                        collector.stop("posted");
                        await this.interaction.editReply({
                            components: [this.buildFinalContainer(` Poll posted! ${url}`)],
                        });
                    } catch (error) {
                        // Keep the editor open so the user can fix the problem and try again
                        this.errorText = error instanceof Error ? error.message : String(error);
                        await this.interaction.editReply({
                            components: [this.buildContainer()],
                        });
                    }
                    break;

                case "cancel":
                    collector.stop("cancelled");
                    await i.update({
                        components: [this.buildFinalContainer("Poll cancelled")],
                    });
                    break;
            }
        });

        collector.on("end", async (_collected, reason) => {
            if (reason === "time") {
                await this.interaction.editReply({
                    components: [
                        this.buildFinalContainer(
                            "Poll editor timed out. Run `/poll create` again.",
                        ),
                    ],
                });
            }
        });
    }

    /**
     * Opens a modal with one text box, then re-renders the editor with the new value.
     * Modal submits aren't seen by the message collector, so we wait for it separately.
     */
    private async askForText(
        button: ButtonInteraction,
        label: string,
        maxLength: number,
        currentValue: string,
        apply: (value: string) => void,
    ): Promise<void> {
        const modalId = `${this.id("modal")};${button.id}`;
        const input = new TextInputBuilder()
            .setCustomId("value")
            .setLabel(label)
            .setStyle(maxLength > 100 ? TextInputStyle.Paragraph : TextInputStyle.Short)
            .setMaxLength(maxLength)
            .setRequired(true);
        if (currentValue) input.setValue(currentValue);

        await button.showModal(
            new ModalBuilder()
                .setCustomId(modalId)
                .setTitle(label)
                .addComponents(new ActionRowBuilder<TextInputBuilder>().addComponents(input)),
        );

        let submitted: ModalSubmitInteraction;
        try {
            submitted = await button.awaitModalSubmit({
                filter: (m) => m.customId === modalId,
                time: MODAL_TIMEOUT_MS,
            });
        } catch {
            return; // Modal closed or timed out, nothing to change
        }

        const value = submitted.fields.getTextInputValue("value").trim();
        if (value) {
            this.errorText = null;
            apply(value);
        }

        if (submitted.isFromMessage()) {
            await submitted.update({ components: [this.buildContainer()] });
        } else {
            await submitted.deferUpdate();
        }
    }
}

// Subcommand handlers

/**
 * Finds the channel polls should go to
 */
async function getPollChannel(interaction: ChatInputCommandInteraction<"cached" | "raw">) {
    const [settings] = await db
        .select()
        .from(pollSettings)
        .where(eq(pollSettings.guildId, interaction.guildId));

    if (settings) {
        const channel = await interaction.client.channels
            .fetch(settings.channelId)
            .catch(() => null);
        if (channel?.isSendable()) return channel;
    }

    return interaction.channel ?? null;
}

type Poll = typeof polls.$inferSelect;

function answerLetter(index: number): string {
    return String.fromCodePoint(0x1f1e6 + index);
}

async function getVoteCounts(pollId: number): Promise<Map<number, number>> {
    const rows = await db
        .select({ answerIndex: pollVotes.answerIndex, votes: count() })
        .from(pollVotes)
        .where(eq(pollVotes.pollId, pollId))
        .groupBy(pollVotes.answerIndex);
    return new Map(rows.map((row) => [row.answerIndex, row.votes]));
}

function buildPollContainer(poll: Poll, counts: Map<number, number>): ContainerBuilder {
    const answerLines = poll.answers
        .map((answer, i) => `${answerLetter(i)} ${answer} (${counts.get(i) ?? 0})`)
        .join("\n");

    const voteSelect = new StringSelectMenuBuilder()
        .setCustomId(`pollvote;${poll.id}`)
        .setPlaceholder(
            poll.allowMultiselect
                ? "Select one or more answers (anonymous)"
                : "Select an answer (anonymous)",
        )
        .setMaxValues(poll.allowMultiselect ? poll.answers.length : 1)
        .addOptions(
            ...poll.answers.map((answer, i) => ({
                label: answer,
                value: i.toString(),
                emoji: answerLetter(i),
            })),
            { label: "Remove my vote", value: "clear", emoji: "🗑️" },
        );

    const container = new ContainerBuilder()
        .setAccentColor(DEFAULT_EMBED_COLOR)
        .addTextDisplayComponents((text) =>
            text.setContent(
                `# Poll #${poll.id}\n${poll.question}\n\n${answerLines}\n\n-# Requested by <@${poll.createdBy}>`,
            ),
        );
    if (poll.anonymous) {
        container.addActionRowComponents(
            new ActionRowBuilder<StringSelectMenuBuilder>().addComponents(voteSelect),
        );
    }
    return container;
}

function getReactionCounts(poll: Poll, message: Message): Map<number, number> {
    return new Map(
        poll.answers.map((_, i) => {
            const reaction = message.reactions.cache.find((r) => r.emoji.name === answerLetter(i));
            return [i, reaction ? reaction.count - (reaction.me ? 1 : 0) : 0];
        }),
    );
}

export async function handlePollReaction(
    reaction: MessageReaction | PartialMessageReaction,
    user: User | PartialUser,
    added: boolean,
): Promise<boolean> {
    const [poll] = await db
        .select()
        .from(polls)
        .where(and(eq(polls.messageId, reaction.message.id), eq(polls.anonymous, false)));
    if (!poll) return false;

    const message = reaction.message.partial ? await reaction.message.fetch() : reaction.message;
    const isAnswer = poll.answers.some((_, i) => answerLetter(i) === reaction.emoji.name);
    if (!isAnswer) return true;

    if (added && !poll.allowMultiselect) {
        for (const other of message.reactions.cache.values()) {
            if (other.emoji.name === reaction.emoji.name || other.count <= 1) continue;
            const voters = other.users.cache.has(user.id)
                ? other.users.cache
                : await other.users.fetch();
            if (voters.has(user.id)) await other.users.remove(user.id);
        }
    }

    await message.edit({
        components: [buildPollContainer(poll, getReactionCounts(poll, message))],
    });
    return true;
}

async function postUntimedPoll(
    interaction: ChatInputCommandInteraction<"cached" | "raw">,
    channel: SendableChannels,
    draft: PollDraft,
): Promise<string> {
    const [poll] = await db
        .insert(polls)
        .values({
            guildId: interaction.guildId,
            channelId: channel.id,
            question: draft.question,
            answers: draft.answers,
            allowMultiselect: draft.allowMultiselect,
            anonymous: draft.anonymous,
            createdBy: interaction.user.id,
        })
        .returning();
    if (!poll) throw new Error("Couldn't save the poll.");

    let message: Message | undefined;
    try {
        message = await channel.send({
            components: [buildPollContainer(poll, new Map())],
            flags: MessageFlags.IsComponentsV2,
            allowedMentions: { parse: [] },
        });
        await db.update(polls).set({ messageId: message.id }).where(eq(polls.id, poll.id));
        if (!poll.anonymous) {
            for (let i = 0; i < poll.answers.length; i++) {
                await message.react(answerLetter(i));
            }
        }
        return message.url;
    } catch {
        await message?.delete().catch(() => {});
        await db.delete(polls).where(eq(polls.id, poll.id));
        throw new Error(
            "Couldn't post the poll! Possibly missing Send Messages or Add Reactions permission in that channel.",
        );
    }
}

export async function handlePollVote(interaction: StringSelectMenuInteraction) {
    const pollId = Number(interaction.customId.split(";")[1]);
    const [poll] = await db.select().from(polls).where(eq(polls.id, pollId));
    if (!poll) {
        return interaction.reply({
            content: "This poll no longer exists",
            flags: MessageFlags.Ephemeral,
        });
    }

    const userId = interaction.user.id;
    const choices = interaction.values.includes("clear") ? [] : interaction.values.map(Number);

    await db.transaction(async (tx) => {
        await tx
            .delete(pollVotes)
            .where(and(eq(pollVotes.pollId, pollId), eq(pollVotes.userId, userId)));
        if (choices.length > 0) {
            await tx.insert(pollVotes).values(
                choices.map((answerIndex) => ({
                    pollId,
                    userId,
                    answerIndex,
                })),
            );
        }
    });

    await interaction.update({
        components: [buildPollContainer(poll, await getVoteCounts(pollId))],
    });
}

async function createPoll(interaction: ChatInputCommandInteraction<"cached" | "raw">) {
    // The editor handles question, answers and multiselect.
    // This callback runs when the user presses "Post poll".
    const editor = new pollEditor(interaction, async (draft) => {
        const channel = await getPollChannel(interaction);
        if (!channel?.isSendable()) {
            throw new Error(
                "I can't send messages in the poll channel. Ask an admin to check `/poll set`.",
            );
        }

        return postUntimedPoll(interaction, channel, draft);
    });

    await editor.start();
}

async function deletePoll(interaction: ChatInputCommandInteraction<"cached" | "raw">) {
    if (!interaction.memberPermissions.has(PermissionFlagsBits.ManageMessages)) {
        return interaction.reply({
            content: "You need the Manage Messages permission to delete polls.",
            flags: MessageFlags.Ephemeral,
        });
    }

    const messageId = interaction.options.getString("message_id", true).trim();
    const channel = await getPollChannel(interaction);
    const message =
        channel && "messages" in channel
            ? await channel.messages.fetch(messageId).catch(() => null)
            : null;

    const [untimedPoll] =
        message && !message.poll
            ? await db.select().from(polls).where(eq(polls.messageId, message.id))
            : [];

    if (
        !message ||
        message.author.id !== interaction.client.user.id ||
        (!message.poll && !untimedPoll)
    ) {
        return interaction.reply({
            content: "Invalid message ID",
            flags: MessageFlags.Ephemeral,
        });
    }

    await message.delete();
    if (untimedPoll) await db.delete(polls).where(eq(polls.id, untimedPoll.id));
    return interaction.reply({
        content: "Poll deleted",
        flags: MessageFlags.Ephemeral,
    });
}

async function setPollChannel(interaction: ChatInputCommandInteraction<"cached" | "raw">) {
    // setDefaultMemberPermissions can only lock the whole /poll command, so "set" checks here instead
    if (!interaction.memberPermissions.has(PermissionFlagsBits.Administrator)) {
        return interaction.reply({
            content: "Only server admins can choose the poll channel.",
            flags: MessageFlags.Ephemeral,
        });
    }

    const channel = interaction.options.getChannel("channel", true);

    await db
        .insert(pollSettings)
        .values({ guildId: interaction.guildId, channelId: channel.id })
        .onConflictDoUpdate({
            target: pollSettings.guildId,
            set: { channelId: channel.id, updatedAt: new Date() },
        });

    return interaction.reply({
        content: `Polls will now be sent to <#${channel.id}>.`,
        flags: MessageFlags.Ephemeral,
    });
}

export default command;
