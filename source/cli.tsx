#!/usr/bin/env node
import { setupDb } from "./db/setup.ts";
setupDb();

import React from "react";
import path from "path";
import os from "os";
import fs from "fs/promises";
import { render } from "ink";
import { Command } from "@commander-js/extra-typings";
import { fileExists } from "./fs-utils.ts";
import App from "./app.tsx";
import { readConfig, readMetadata, readKeyForModel, AUTOFIX_KEYS } from "./config.ts";
import { tokenCounts } from "./token-tracker.ts";
import { getMcpClient, connectMcpServer, shutdownMcpClients } from "./tools/tool-defs/mcp.ts";
import OpenAI from "openai";
import { LlmMessage } from "./compilers/standard.ts";
import { FirstTimeSetup } from "./first-time-setup.tsx";
import { PreflightModelAuth, PreflightAutofixAuth } from "./preflight-auth.tsx";
import { Transport } from "./transports/transport-common.ts";
import { LocalTransport } from "./transports/local.ts";
import { DockerTransport, manageContainer } from "./transports/docker.ts";
import { readUpdates, markUpdatesSeen } from "./update-notifs/update-notifs.ts";
import { migrate } from "./db/migrate.ts";
import { run } from "./compilers/run.ts";
import { loadInputHistory } from "./input-history/index.ts";

const __dirname = import.meta.dirname;

const CONFIG_STANDARD_DIR = path.join(os.homedir(), ".config/octofriend/");
const CONFIG_JSON5_FILE = path.join(CONFIG_STANDARD_DIR, "octofriend.json5")

const cli = new Command()
.description("If run with no subcommands, runs Octo interactively.")
.option("--config <path>")
.option("--unchained", "Skips confirmation for all tools, running them immediately. Dangerous.")
.option(
  "--connect <target>",
  "Connect to a Docker container. For example, octo --connect docker:some-container-name"
).action(async (opts) => {
  const transport = new LocalTransport();
  try {
    await runMain({
      config: opts.config,
      unchained: opts.unchained,
      transport,
    });
  } finally {
    await transport.close();
  }
});

const docker = cli.command("docker").description("Sandbox Octo inside Docker");
docker.command("connect")
.description("Sandbox Octo inside an already-running container")
.option("--config <path>")
.option("--unchained", "Skips confirmation for all tools, running them immediately. Dangerous.")
.argument(
  "<target>",
  "The Docker container"
).action(async (target, opts) => {
  const transport = new DockerTransport({ type: "container", container: target });

  try {
    await runMain({
      config: opts.config,
      unchained: opts.unchained,
      transport,
    });
  } finally {
    await transport.close();
  }
});

docker.command("run")
.description("Run a Docker image and sandbox Octo inside it, shutting it down when Octo shuts down")
.option("--config <path>")
.option("--unchained", "Skips confirmation for all tools, running them immediately. Dangerous.")
.argument(
  "[args...]",
  "The args to pass to `docker run`"
).action(async (args, opts) => {
  const transport = new DockerTransport({
    type: "image",
    image: await manageContainer(args),
  });

  try {
    await runMain({
      config: opts.config,
      unchained: opts.unchained,
      transport,
    });
  } finally {
    await transport.close();
  }
});

async function runMain(opts: {
  config?: string,
  unchained?: boolean,
  transport: Transport,
}) {
  try {
	  const metadata = await readMetadata();
	  let { config, configPath } = await loadConfig(opts.config);

    // Connect to all MCP servers on boot
    if(config.mcpServers && Object.keys(config.mcpServers).length > 0) {
      for(const server of Object.keys(config.mcpServers)) {
        console.log("Connecting to", server, "MCP server...");
        // Run the basic connection setup with logging enabled, so that first-time setup gets logged
        const client = await connectMcpServer(server, config, true);
        await client.close();
        // Then run the cache setup codepath, so future results use a cached client with logging off
        await getMcpClient(server, config);
      }
      console.log("All MCP servers connected.");
    }

	  const { waitUntilExit } = render(
      <App
        config={config}
        configPath={configPath}
        metadata={metadata}
        unchained={!!opts.unchained}
        transport={opts.transport}
        updates={await readUpdates()}
        inputHistory={await loadInputHistory()}
      />,
      {
        exitOnCtrlC: false,
      }
    );

    await waitUntilExit();

    console.log("\nApprox. tokens used:");
    if(Object.keys(tokenCounts()).length === 0) {
      console.log("0");
    }
    else {
      for(const [ model, count ] of Object.entries(tokenCounts())) {
        const input = count.input.toLocaleString();
        const output = count.output.toLocaleString();
        console.log(`${model}: ${input} input, ${output} output`);
      }
    }
  } finally {
    await shutdownMcpClients();
  }
}

cli.command("version")
.description("Prints the current version")
.action(async () => {
	const metadata = await readMetadata();
  console.log(metadata.version);
});

cli.command("init")
.description("Create a fresh config file for Octo")
.action(() => {
  render(
    <FirstTimeSetup configPath={CONFIG_JSON5_FILE} />
  );
});

cli.command("changelog")
.description("List the changelog")
.action(async () => {
  const changelog = await fs.readFile(path.join(__dirname, "../../CHANGELOG.md"), "utf8");
  console.log(changelog);
});

cli.command("list")
.description("List all models you've configured with Octo")
.action(async () => {
  const { config } = await loadConfigWithoutReauth();
  console.log(config.models.map(m => m.nickname).join("\n"));
});

const bench = cli.command("bench");
bench.command("tps")
.description("Benchmark tokens/sec from your API provider")
.option("--model <model-nickname>", "The nickname you gave for the model you want to use. If unspecified, uses your default model")
.option("--prompt <prompt>", "Custom prompt to benchmark with. If omitted, uses the default prompt.")
.action(async (opts) => {
  const { config } = await loadConfigWithoutReauth();
  const model = opts.model ? config.models.find(m => m.nickname === opts.model) : config.models[0];

  if(model == null) {
    console.error(`No model with the nickname ${opts.model} found. Did you add it to Octo?`);
    console.error("The available models are:");
    console.error("- " + config.models.map(m => m.nickname).join("\n- "));
    process.exit(1);
  }
  console.log("Benchmarking", model.nickname);
  const abortController = new AbortController();
  const timer = setInterval(() => {
    console.log("Still working...");
  }, 5000);
  const start = new Date();
  let firstToken: Date | null = null;
  const tokenTimestamps: Date[] = [];
  const result = await run({
    config,
    skipSystemPrompt: true,
    modelOverride: model.nickname,
    messages: [
      {
        role: "user",
        content: opts.prompt ?? "Write me a short story about a frog going to the moon. Do not use ANY tools.",
      }
    ],
    onTokens: () => {
      const now = new Date();
      tokenTimestamps.push(now);
      if(firstToken == null) firstToken = now;
    },
    onAutofixJson: () => {},
    abortSignal: abortController.signal,
    transport: new LocalTransport(),
  });

  clearInterval(timer);
  const end = new Date();

  const first: null | Date = firstToken as null | Date;
  if(first == null) {
    console.log("No tokens sent");
    return;
  }

  const ttft = first.getTime() - start.getTime();
  const tokenElapsed = end.getTime() - first.getTime();

  const firstResult = result[0];
  if(firstResult.role !== "assistant") throw new Error("No assistant response");
  const tokens = firstResult.outputTokens;
  const seconds = tokenElapsed/1000;
  // Calculate inter-token latencies
  const interTokenLatencies: number[] = [];
  for(let i = 1; i < tokenTimestamps.length; i++) {
    const latency = tokenTimestamps[i].getTime() - tokenTimestamps[i-1].getTime();
    interTokenLatencies.push(latency);
  }

  const minLatency = Math.min(...interTokenLatencies);
  const maxLatency = Math.max(...interTokenLatencies);
  const avgLatency = interTokenLatencies.reduce((a, b) => a + b, 0) / interTokenLatencies.length;

  console.log(`\n
Tokens: ${tokens}
Time: ${seconds}s
Time to first token: ${ttft / 1000}s
Inter-token latencies:
  Min: ${minLatency}ms
  Max: ${maxLatency}ms
  Avg: ${avgLatency.toFixed(2)}ms
Tok/sec output: ${tokens/seconds}
`);
});


cli.command("prompt")
.description("Sends a prompt to a model")
.option("--system <prompt>", "An optional system prompt")
.option("--model <model-nickname>", "The nickname you gave for the model you want to use. If unspecified, uses your default model")
.argument("<prompt>", "The prompt you want to send to this model")
.action(async (prompt, opts) => {
  const { config } = await loadConfig();
  const model = opts.model ? config.models.find(m => m.nickname === opts.model) : config.models[0];

  if(model == null) {
    console.error(`No model with the nickname ${opts.model} found. Did you add it to Octo?`);
    console.error("The available models are:");
    console.error("- " + config.models.map(m => m.nickname).join("\n- "));
    process.exit(1);
  }

  const apiKey = await readKeyForModel(model, config);
  if(apiKey == null) {
    console.error(`${model.nickname} doesn't have an API key set up.`);
    if(model.apiEnvVar) {
      console.error(`It was set to use the ${model.apiEnvVar} env var, but that env var doesn't exist in the current shell. Hint: do you need to re-source your .bash_profile or .zshrc?`);
    }
    process.exit(1);
  }

  const client = new OpenAI({
    apiKey,
    baseURL: model.baseUrl,
  });

  const messages: LlmMessage[] = [];
  if(opts.system) {
    messages.push({
      role: "system",
      content: opts.system,
    });
  }
  messages.push({
    role: "user",
    content: prompt,
  });

  const response = await client.chat.completions.create({
    model: model.model,
    messages,
    stream: true,
  });

  for await(const chunk of response) {
    const content = chunk.choices[0].delta?.content;
    if(content) process.stdout.write(content);
  }
  process.stdout.write("\n");
});

async function loadConfig(path?: string) {
	let { config, configPath } = await loadConfigWithoutReauth(path);
  let defaultModel = config.models[0];
  if(!await readKeyForModel(defaultModel, config)) {
    const { waitUntilExit } = render(
      <PreflightModelAuth
        error="It looks like we need to set up auth for your default model"
        model={defaultModel}
        config={config}
        configPath={configPath}
      />
    );
    await waitUntilExit();
    const reloaded = await loadConfigWithoutReauth(path);
    config = reloaded.config;
    configPath = reloaded.configPath;
    defaultModel = config.models[0];
    if(!await readKeyForModel(defaultModel, config)) process.exit(1);
  }

  for(const key of AUTOFIX_KEYS) {
    let autofixModel = config[key];
    if(autofixModel) {
      if(!await readKeyForModel(autofixModel, config)) {
        const { waitUntilExit } = render(
          <PreflightAutofixAuth
            autofixKey={key}
            model={autofixModel}
            config={config}
            configPath={configPath}
          />
        );
        await waitUntilExit();
        const reloaded = await loadConfigWithoutReauth(path);
        config = reloaded.config;
        configPath = reloaded.configPath;
        autofixModel = config[key];
        if(autofixModel && !await readKeyForModel(autofixModel, config)) process.exit(1);
      }
    }
  }

  return { config, configPath };
}

async function loadConfigWithoutReauth(configPath?: string) {
  if(configPath) return { configPath, config: await readConfig(configPath) };

  if(await fileExists(CONFIG_JSON5_FILE)) {
    return { configPath: CONFIG_JSON5_FILE, config: await readConfig(CONFIG_JSON5_FILE) };
  }

  // This is first-time setup; mark all updates as seen to avoid showing an update message on boot
  await markUpdatesSeen();
	const { waitUntilExit } = render(
    <FirstTimeSetup configPath={CONFIG_JSON5_FILE} />
  );
  await waitUntilExit();

  if(await fileExists(CONFIG_JSON5_FILE)) {
    return { configPath: CONFIG_JSON5_FILE, config: await readConfig(CONFIG_JSON5_FILE) };
  }

  process.exit(1);
}

// Session management commands
const session = cli.command("session").description("Manage conversation sessions");

session.command("list")
.description("List all saved sessions")
.option("--limit <number>", "Maximum number of sessions to display", "20")
.action(async (opts) => {
  const { sessionManager } = await import("./sessions/index.ts");
  const sessions = await sessionManager.listSessions(parseInt(opts.limit));
  
  if (sessions.length === 0) {
    console.log("No sessions found.");
    return;
  }

  console.log("Saved Sessions:");
  console.log("─".repeat(80));
  
  for (const session of sessions) {
    const date = session.updatedAt.toLocaleDateString();
    const time = session.updatedAt.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
    console.log(`${session.sessionId.slice(0, 8)}... ${session.name}`);
    console.log(`  📅 ${date} ${time}${session.description ? ` - ${session.description}` : ""}`);
    console.log(`  💬 ${session.history.length} messages${session.modelOverride ? ` (Model: ${session.modelOverride})` : ""}`);
    console.log();
  }
});

session.command("search")
.description("Search sessions by name or description")
.argument("<query>", "Search query")
.option("--limit <number>", "Maximum number of results", "10")
.action(async (query, opts) => {
  const { sessionManager } = await import("./sessions/index.ts");
  const sessions = await sessionManager.searchSessions(query, parseInt(opts.limit));
  
  if (sessions.length === 0) {
    console.log(`No sessions found matching "${query}".`);
    return;
  }

  console.log(`Search Results for "${query}":`);
  console.log("─".repeat(80));
  
  for (const session of sessions) {
    console.log(`${session.sessionId.slice(0, 8)}... ${session.name}`);
    if (session.description) {
      console.log(`  📝 ${session.description}`);
    }
    console.log(`  📅 ${session.updatedAt.toLocaleDateString()} - ${session.history.length} messages`);
    console.log();
  }
});

session.command("show")
.description("Show details of a specific session")
.argument("<session-id>", "Session ID (can be partial)")
.action(async (sessionIdPartial) => {
  const { sessionManager } = await import("./sessions/index.ts");
  const sessions = await sessionManager.listSessions();
  const session = sessions.find(s => s.sessionId.startsWith(sessionIdPartial));
  
  if (!session) {
    console.error(`No session found with ID starting with "${sessionIdPartial}"`);
    process.exit(1);
  }

  console.log(`Session: ${session.name}`);
  console.log(`ID: ${session.sessionId}`);
  console.log(`Created: ${session.createdAt.toLocaleString()}`);
  console.log(`Updated: ${session.updatedAt.toLocaleString()}`);
  if (session.description) {
    console.log(`Description: ${session.description}`);
  }
  if (session.modelOverride) {
    console.log(`Model Override: ${session.modelOverride}`);
  }
  console.log(`Messages: ${session.history.length}`);
  
  if (session.history.length > 0) {
    console.log("\nRecent Messages:");
    console.log("─".repeat(40));
    
    const recentMessages = session.history.slice(-5);
    for (const msg of recentMessages) {
      if (msg.type === "user") {
        console.log(`👤 User: ${msg.content.slice(0, 100)}${msg.content.length > 100 ? "..." : ""}`);
      } else if (msg.type === "assistant") {
        console.log(`🤖 Assistant: ${msg.content.slice(0, 100)}${msg.content.length > 100 ? "..." : ""}`);
      }
    }
  }
});

session.command("delete")
.description("Delete a session")
.argument("<session-id>", "Session ID (can be partial)")
.option("--confirm", "Skip confirmation prompt")
.action(async (sessionIdPartial, opts) => {
  const { sessionManager } = await import("./sessions/index.ts");
  const sessions = await sessionManager.listSessions();
  const session = sessions.find(s => s.sessionId.startsWith(sessionIdPartial));
  
  if (!session) {
    console.error(`No session found with ID starting with "${sessionIdPartial}"`);
    process.exit(1);
  }

  if (!opts.confirm) {
    console.log(`Found session: ${session.name}`);
    console.log("Use --confirm flag to delete this session.");
    process.exit(1);
  }

  const deleted = await sessionManager.deleteSession(session.sessionId);
  if (deleted) {
    console.log(`Session "${session.name}" deleted successfully.`);
  } else {
    console.error("Failed to delete session.");
    process.exit(1);
  }
});

session.command("export")
.description("Export session to JSON file")
.argument("<session-id>", "Session ID (can be partial)")
.option("-o, --output <file>", "Output file path (default: session-<id>.json)")
.action(async (sessionIdPartial, opts) => {
  const { sessionManager } = await import("./sessions/index.ts");
  const sessions = await sessionManager.listSessions();
  const session = sessions.find(s => s.sessionId.startsWith(sessionIdPartial));
  
  if (!session) {
    console.error(`No session found with ID starting with "${sessionIdPartial}"`);
    process.exit(1);
  }

  const outputFile = opts.output || `session-${session.sessionId.slice(0, 8)}.json`;
  
  try {
    await fs.writeFile(outputFile, JSON.stringify(session, null, 2), "utf8");
    console.log(`Session exported to ${outputFile}`);
  } catch (error) {
    console.error(`Failed to export session: ${error}`);
    process.exit(1);
  }
});

session.command("rename")
.description("Rename a session")
.argument("<session-id>", "Session ID (can be partial)")
.argument("<new-name>", "New name for the session")
.action(async (sessionIdPartial, newName) => {
  const { sessionManager } = await import("./sessions/index.ts");
  const sessions = await sessionManager.listSessions();
  const session = sessions.find(s => s.sessionId.startsWith(sessionIdPartial));
  
  if (!session) {
    console.error(`No session found with ID starting with "${sessionIdPartial}"`);
    process.exit(1);
  }

  const updated = await sessionManager.renameSession(session.sessionId, newName);
  if (updated) {
    console.log(`Session renamed from "${session.name}" to "${newName}"`);
  } else {
    console.error("Failed to rename session.");
    process.exit(1);
  }
});

session.command("merge")
.description("Merge multiple sessions into one")
.argument("<target-session-id>", "Target session ID (sessions will be merged into this one)")
.argument("<source-session-ids...>", "Source session IDs to merge (space-separated)")
.option("-n, --name <name>", "Name for the merged session")
.action(async (targetSessionId, sourceSessionIds, opts) => {
  const { sessionManager } = await import("./sessions/index.ts");
  const sessions = await sessionManager.listSessions();
  
  const targetSession = sessions.find(s => s.sessionId.startsWith(targetSessionId));
  if (!targetSession) {
    console.error(`No target session found with ID starting with "${targetSessionId}"`);
    process.exit(1);
  }

  const sourceSessionsIds = sourceSessionIds.map((partialId: string) => {
    const session = sessions.find(s => s.sessionId.startsWith(partialId));
    if (!session) {
      console.error(`No source session found with ID starting with "${partialId}"`);
      process.exit(1);
    }
    return session.sessionId;
  });

  const mergedSession = await sessionManager.mergeSessions(
    targetSession.sessionId, 
    sourceSessionsIds,
    opts.name
  );
  
  if (mergedSession) {
    console.log(`Successfully merged ${sourceSessionIds.length} sessions into "${mergedSession.name}"`);
    console.log(`Total messages: ${mergedSession.history.length}`);
  } else {
    console.error("Failed to merge sessions.");
    process.exit(1);
  }
});

session.command("duplicate")
.description("Duplicate a session")
.argument("<session-id>", "Session ID to duplicate (can be partial)")
.option("-n, --name <name>", "Name for the duplicated session")
.action(async (sessionIdPartial, opts) => {
  const { sessionManager } = await import("./sessions/index.ts");
  const sessions = await sessionManager.listSessions();
  const session = sessions.find(s => s.sessionId.startsWith(sessionIdPartial));
  
  if (!session) {
    console.error(`No session found with ID starting with "${sessionIdPartial}"`);
    process.exit(1);
  }

  const duplicated = await sessionManager.duplicateSession(session.sessionId, opts.name);
  if (duplicated) {
    console.log(`Session "${session.name}" duplicated as "${duplicated.name}"`);
    console.log(`New session ID: ${duplicated.sessionId}`);
  } else {
    console.error("Failed to duplicate session.");
    process.exit(1);
  }
});

session.command("stats")
.description("Show session statistics")
.action(async () => {
  const { sessionManager } = await import("./sessions/index.ts");
  const stats = await sessionManager.getSessionStats();
  
  console.log("Session Statistics:");
  console.log("─".repeat(30));
  console.log(`Total sessions: ${stats.totalSessions}`);
  console.log(`Active this week: ${stats.recentSessions}`);
  
  if (stats.totalSessions > 0) {
    const sessions = await sessionManager.listSessions();
    const totalMessages = sessions.reduce((sum, s) => sum + s.history.length, 0);
    const avgMessages = Math.round(totalMessages / sessions.length);
    
    console.log(`Total messages: ${totalMessages}`);
    console.log(`Average messages per session: ${avgMessages}`);
    
    // Find most active session
    const mostActive = sessions.reduce((max, s) => 
      s.history.length > max.history.length ? s : max
    );
    
    console.log(`Most active session: "${mostActive.name}" (${mostActive.history.length} messages)`);
  }
});

// Sub-agent management commands
const subagent = cli.command("subagent").description("Manage sub-agents");

subagent.command("list")
.description("List all sub-agents")
.option("--active-only", "Show only active sub-agents")
.action(async (opts) => {
  const { subAgentManager } = await import("./subagents/index.ts");
  const agents = await subAgentManager.listSubAgents(opts.activeOnly);
  
  if (agents.length === 0) {
    console.log("No sub-agents found.");
    return;
  }

  console.log("Sub-Agents:");
  console.log("─".repeat(80));
  
  for (const agent of agents) {
    const status = agent.isActive ? "🟢 Active" : "🔴 Inactive";
    console.log(`${agent.agentId.slice(0, 8)}... ${agent.name} (${status})`);
    if (agent.description) {
      console.log(`  📝 ${agent.description}`);
    }
    console.log(`  🛠️  Tools: ${agent.tools.join(', ')}`);
    console.log(`  📅 Updated: ${agent.updatedAt.toLocaleDateString()}`);
    console.log();
  }
});

subagent.command("create")
.description("Create a new sub-agent")
.argument("<name>", "Name of the sub-agent")
.argument("<system-prompt>", "System prompt for the sub-agent")
.argument("<tools>", "Comma-separated list of tools")
.option("-d, --description <desc>", "Description of the sub-agent")
.action(async (name, systemPrompt, toolsStr, opts) => {
  const { subAgentManager } = await import("./subagents/index.ts");
  const tools = toolsStr.split(',').map((t: string) => t.trim()).filter((t: string) => t.length > 0);
  
  const agent = await subAgentManager.createSubAgent({
    name,
    description: opts.description,
    systemPrompt,
    tools,
    metadata: { createdBy: "cli", createdAt: new Date().toISOString() }
  });
  
  console.log(`Sub-agent "${name}" created successfully!`);
  console.log(`ID: ${agent.agentId}`);
  console.log(`Tools: ${tools.join(', ')}`);
});

subagent.command("show")
.description("Show details of a specific sub-agent")
.argument("<agent-id>", "Sub-agent ID (can be partial)")
.action(async (agentIdPartial) => {
  const { subAgentManager } = await import("./subagents/index.ts");
  const agents = await subAgentManager.listSubAgents();
  const agent = agents.find(a => a.agentId.startsWith(agentIdPartial));
  
  if (!agent) {
    console.error(`No sub-agent found with ID starting with "${agentIdPartial}"`);
    process.exit(1);
  }

  console.log(`Sub-Agent: ${agent.name}`);
  console.log(`ID: ${agent.agentId}`);
  console.log(`Status: ${agent.isActive ? "🟢 Active" : "🔴 Inactive"}`);
  if (agent.description) {
    console.log(`Description: ${agent.description}`);
  }
  console.log(`Tools: ${agent.tools.join(', ')}`);
  console.log(`Created: ${agent.createdAt.toLocaleString()}`);
  console.log(`Updated: ${agent.updatedAt.toLocaleString()}`);
  console.log(`\nSystem Prompt:`);
  console.log("─".repeat(40));
  console.log(agent.systemPrompt);
});

subagent.command("activate")
.description("Activate a sub-agent")
.argument("<agent-id>", "Sub-agent ID (can be partial)")
.action(async (agentIdPartial) => {
  const { subAgentManager } = await import("./subagents/index.ts");
  const agents = await subAgentManager.listSubAgents();
  const agent = agents.find(a => a.agentId.startsWith(agentIdPartial));
  
  if (!agent) {
    console.error(`No sub-agent found with ID starting with "${agentIdPartial}"`);
    process.exit(1);
  }

  if (agent.isActive) {
    console.log(`Sub-agent "${agent.name}" is already active.`);
    return;
  }

  const updated = await subAgentManager.toggleSubAgent(agent.agentId);
  if (updated && updated.isActive) {
    console.log(`Sub-agent "${agent.name}" activated successfully.`);
  } else {
    console.error("Failed to activate sub-agent.");
    process.exit(1);
  }
});

subagent.command("deactivate")
.description("Deactivate a sub-agent")
.argument("<agent-id>", "Sub-agent ID (can be partial)")
.action(async (agentIdPartial) => {
  const { subAgentManager } = await import("./subagents/index.ts");
  const agents = await subAgentManager.listSubAgents();
  const agent = agents.find(a => a.agentId.startsWith(agentIdPartial));
  
  if (!agent) {
    console.error(`No sub-agent found with ID starting with "${agentIdPartial}"`);
    process.exit(1);
  }

  if (!agent.isActive) {
    console.log(`Sub-agent "${agent.name}" is already inactive.`);
    return;
  }

  const updated = await subAgentManager.toggleSubAgent(agent.agentId);
  if (updated && !updated.isActive) {
    console.log(`Sub-agent "${agent.name}" deactivated successfully.`);
  } else {
    console.error("Failed to deactivate sub-agent.");
    process.exit(1);
  }
});

subagent.command("delete")
.description("Delete a sub-agent")
.argument("<agent-id>", "Sub-agent ID (can be partial)")
.option("--confirm", "Skip confirmation prompt")
.action(async (agentIdPartial, opts) => {
  const { subAgentManager } = await import("./subagents/index.ts");
  const agents = await subAgentManager.listSubAgents();
  const agent = agents.find(a => a.agentId.startsWith(agentIdPartial));
  
  if (!agent) {
    console.error(`No sub-agent found with ID starting with "${agentIdPartial}"`);
    process.exit(1);
  }

  if (!opts.confirm) {
    console.log(`Found sub-agent: ${agent.name}`);
    console.log("Use --confirm flag to delete this sub-agent.");
    process.exit(1);
  }

  const deleted = await subAgentManager.deleteSubAgent(agent.agentId);
  if (deleted) {
    console.log(`Sub-agent "${agent.name}" deleted successfully.`);
  } else {
    console.error("Failed to delete sub-agent.");
    process.exit(1);
  }
});

subagent.command("export")
.description("Export sub-agent to JSON file")
.argument("<agent-id>", "Sub-agent ID (can be partial)")
.option("-o, --output <file>", "Output file path (default: agent-<id>.json)")
.action(async (agentIdPartial, opts) => {
  const { subAgentManager } = await import("./subagents/index.ts");
  const agents = await subAgentManager.listSubAgents();
  const agent = agents.find(a => a.agentId.startsWith(agentIdPartial));
  
  if (!agent) {
    console.error(`No sub-agent found with ID starting with "${agentIdPartial}"`);
    process.exit(1);
  }

  const outputFile = opts.output || `agent-${agent.agentId.slice(0, 8)}.json`;
  
  try {
    await subAgentManager.exportSubAgentToFile(agent.agentId, outputFile);
    console.log(`Sub-agent exported to ${outputFile}`);
  } catch (error) {
    console.error(`Failed to export sub-agent: ${error}`);
    process.exit(1);
  }
});

subagent.command("import")
.description("Import sub-agent from JSON file")
.argument("<file>", "JSON file path")
.action(async (filePath) => {
  const { subAgentManager } = await import("./subagents/index.ts");
  
  try {
    const agent = await subAgentManager.importSubAgentFromFile(filePath);
    console.log(`Sub-agent "${agent.name}" imported successfully!`);
    console.log(`ID: ${agent.agentId}`);
  } catch (error) {
    console.error(`Failed to import sub-agent: ${error}`);
    process.exit(1);
  }
});

subagent.command("examples")
.description("Create example sub-agents")
.action(async () => {
  const { subAgentManager } = await import("./subagents/index.ts");
  
  try {
    const agents = await subAgentManager.createExampleSubAgents();
    console.log(`Created ${agents.length} example sub-agents:`);
    for (const agent of agents) {
      console.log(`- ${agent.name}: ${agent.description}`);
    }
  } catch (error) {
    console.error(`Failed to create example sub-agents: ${error}`);
    process.exit(1);
  }
});

migrate().then(() => {
  cli.parse();
});
