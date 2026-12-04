import { EmbedBuilder, MessageFlags, SlashCommandBuilder } from "discord.js";
import type { SlashCommand } from "../types.d.ts";
import {
    currentSemester,
    estimate,
    MAX_BLOCKS_PER_DAY,
    MEAL_PLANS,
} from "../utils/mealPlanCalculator.ts";

//Turns number into money text, i.e dollars(12.5)="$12.50"
const dollars = (n: number) => `$${n.toFixed(2)}`;

// diff > 0: more left than pace (leftovers), diff < 0: spending fast (may run out)
function paceText(diff: number, format: (n: number) => string): string {
    if (Math.abs(diff) < 1) return ":white_check_mark: Right on pace";
    return diff > 0
        ? `:green_circle: ~${format(diff)} to spare`
        : `:red_circle: ~${format(-diff)} over pace, may run out early`;
}
//Builds user's meal plan data
const command: SlashCommand = {
    data: new SlashCommandBuilder()
        .setName("mealplan")
        .setDescription("Check whether your meal blocks and FLEX will last the semester")
        .addStringOption((option) =>
            option
                .setName("plan")
                .setDescription("Your meal plan")
                .setRequired(true)
                .setChoices(...MEAL_PLANS.map((p) => ({ name: p.name, value: p.id }))),
        )
        .addIntegerOption((option) =>
            option
                .setName("blocks")
                .setDescription("Meal blocks you have left")
                .setRequired(true)
                .setMinValue(0),
        )
        .addNumberOption((option) =>
            option
                .setName("flex")
                .setDescription("FLEX dollars you have left")
                .setRequired(true)
                .setMinValue(0),
        ),
    //Where we read user imputs
    async execute(interaction) {
        const planId = interaction.options.getString("plan", true);
        const blocksLeft = interaction.options.getInteger("blocks", true);
        const flexLeft = interaction.options.getNumber("flex", true);
        //What happens when we can't find meal plan
        const plan = MEAL_PLANS.find((p) => p.id === planId);
        if (!plan) {
            return interaction.reply({
                content: "Unknown meal plan.",
                flags: MessageFlags.Ephemeral,
            });
        }
        //Gets today's semester, breaks go to undefined
        const sem = currentSemester();
        if (!sem) {
            return interaction.reply({
                content:
                    "It's not currently a semester, so there's nothing to track until classes start!",
                flags: MessageFlags.Ephemeral,
            });
        }
        //If we are using more blocks/flex than we have
        if (blocksLeft > plan.blocks) {
            return interaction.reply({
                content: `${plan.name} only has ${plan.blocks} blocks per semester. Double-check your balance.`,
                flags: MessageFlags.Ephemeral,
            });
        }
        if (flexLeft > plan.flex) {
            return interaction.reply({
                content: `${plan.name} only has ${dollars(plan.flex)} FLEX per semester. Double-check your balance.`,
                flags: MessageFlags.Ephemeral,
            });
        }
        const r = estimate(plan, blocksLeft, flexLeft, sem);
        /*
        Should output message like
        Green Plan: Fall 2026
        Days Remaining   Blocks/day   FLEX/day
        10 of 114        2.50         $8.00
        Blocks on track?           FLEX on track?
        ~12.4 blocks to spare    ~$5.20 over pace, may run out early
        */
        const embed = new EmbedBuilder()
            .setTitle(`:fork_knife_plate: ${plan.name}: ${sem.name}`)
            .addFields(
                { name: "Days Remaining", value: `${r.daysLeft} of ${r.totalDays}`, inline: true },
                { name: "Blocks/day", value: r.blocksPerDay.toFixed(2), inline: true },
                { name: "FLEX/day", value: dollars(r.flexPerDay), inline: true },
                {
                    name: "Blocks on track?",
                    value: paceText(r.blocksDiff, (n) => `${n.toFixed(1)} blocks`),
                    inline: true,
                },
                { name: "FLEX on track?", value: paceText(r.flexDiff, dollars), inline: true },
            );
        //Message if warned that you cannot spend enough blocks in rest of semester to get to 0
        if (r.overDailyCap) {
            embed.setFooter({
                text: `:warning: You need to spend ${r.blocksPerDay.toFixed(2)} blocks/day when cap is ${MAX_BLOCKS_PER_DAY}`,
            });
        }

        await interaction.reply({ embeds: [embed], flags: MessageFlags.Ephemeral });
    },
};

export default command;
