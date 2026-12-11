import { Events } from "discord.js";
import { handlePollReaction } from "../commands/polls.ts";
import type { Event } from "../types.d.ts";
import { logger, nodeError } from "../utils/log.ts";

const event: Event<Events.MessageReactionRemove> = {
    name: Events.MessageReactionRemove,
    once: false,
    async execute(reaction, user) {
        if (user.bot) return;

        try {
            await handlePollReaction(reaction, user, false);
        } catch (error) {
            logger.error("Error handling poll reaction removal: {error}", {
                error: nodeError(error),
            });
        }
    },
};

export default event;
