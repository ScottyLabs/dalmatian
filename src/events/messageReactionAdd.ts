import { EmbedBuilder, Events, userMention } from "discord.js";
import { handlePollReaction } from "../commands/polls.ts";
import type { Event } from "../types.d.ts";
import { checkReactionRedirect, recordUserPing } from "../utils/reactionRedirect.ts";
import { logger, nodeError } from "../utils/log.ts";

const event: Event<Events.MessageReactionAdd> = {
    name: Events.MessageReactionAdd,
    once: false,
    async execute(reaction, user) {
        try {
            // Ignore bot reactions
            if (user.bot) return;

            if (await handlePollReaction(reaction, user, true)) return;

            // Check if this reaction should trigger a redirect
            if (reaction.partial) {
                reaction = await reaction.fetch();
            }

            const result = await checkReactionRedirect(reaction);

            if (result.removeReaction) {
                await reaction.users.remove(user.id).catch((error) => {
                    logger.warn("Couldn't remove redirect reaction: {error}", {
                        error: nodeError(error),
                    });
                });
            }

            if (!result.shouldRedirect || !result.redirectionInstance) {
                return;
            }

            // Get the message (fetched in checkReactionRedirect)
            const message = reaction.message;

            if (!message.author || !message.guild) {
                logger.error("Cannot send redirect message: invalid message data");
                return;
            }

            // Fetch the redirect channel
            const redirectChannel = await message.guild.channels.fetch(
                result.redirectionInstance.redirectChannelId,
            );

            if (!redirectChannel?.isSendable()) {
                logger.error("Cannot send redirect message: redirect channel not sendable");
                return;
            }

            // Send the redirect message to the redirect channel
            const redirectMessage = `<@${message.author.id}>, please continue ${message.url} here`;

            await redirectChannel.send(redirectMessage);

            // Record the ping for cooldown tracking
            await recordUserPing(message.author.id, result.redirectionInstance.id);

            // Check if logging channel exists
            const loggingID = result.redirectionInstance.loggingChannelId;
            if (loggingID) {
                const loggingChannel = await message.guild.channels.fetch(loggingID);
                if (!loggingChannel?.isSendable()) {
                    logger.error("Cannot send logging message: logging channel not sendable");
                    return;
                }
                const unixTime = Math.floor(Date.now() / 1000);
                const loggingMessage = `${userMention(
                    message.author.id,
                )} was redirected from <#${message.channel.id}> to <#${redirectChannel.id}> by ${userMention(
                    user.id,
                )} at <t:${unixTime}:S> \nmessage: ${message.url}`;
                const embed = new EmbedBuilder().setDescription(loggingMessage);
                // Send the message with supressed notifications
                await loggingChannel.send({
                    embeds: [embed],
                });
            }

            logger.info(`Redirected ${user.tag} reaction to ${message.author.tag}'s message`);
        } catch (error) {
            const err = nodeError(error);
            logger.error(`Error handling message reaction: ${err.message}`);
        }
    },
};

export default event;
