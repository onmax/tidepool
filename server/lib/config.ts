import appEnv from '../env.ts'

// Each value is read when it is used, so a test can set a variable before the call, and a
// Worker reads the value of the current deploy.
const env = () => appEnv.useServerEnv()

export const config = {
  get firehoseFlushMs() { return env().firehoseFlushMs },
  get firehoseEnabled() { return env().firehoseEnabled },
  get rescanAfterMs() { return env().rescanAfterMs },
  get replyFreshnessMs() { return env().replyFreshnessMs },
  get verbose() { return env().verbose },
  get maxDetectsPerHour() { return env().maxDetectsPerHour },
  get maxFirehoseDetectsPerHour() { return env().maxFirehoseDetectsPerHour },
  get maxVisionPerDay() { return env().maxVisionPerDay },
  get maxSubmitVisionPerDay() { return env().maxSubmitVisionPerDay },
  /** The vision model reads screenshots only when the AI Gateway key is set. */
  get visionEnabled() { return env().aiGatewayApiKey !== undefined },
  get visionModel() { return env().visionModel },
  get publicUrl() { return env().publicUrl.replace(/\/$/, '') },
  discord: {
    get guildId() { return env().discordGuildId },
  },
  bluesky: {
    get handle() { return env().blueskyHandle },
    get replyAllowDids() { return env().blueskyReplyAllowDids },
  },
}
