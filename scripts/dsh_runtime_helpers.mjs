// Test-only adapter; production EM observes Agents rather than creating them.
export async function createFixtureAgent(ctx, sessionId, agentOptions, meta) {
  const loop = ctx.get("agentLoop");
  if (typeof loop?.create === "function") return loop.create(sessionId, agentOptions, meta);
  const handle = await ctx.get("agents").create({ sessionId, agentOptions, meta });
  return handle.agent;
}
