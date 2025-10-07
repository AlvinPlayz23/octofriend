import React, { useState, useEffect } from "react";
import { Box, Text, useInput } from "ink";
import { SubAgentData, subAgentManager } from "../subagents/index.ts";
import SelectInput from "./ink/select-input.tsx";
import { IndicatorComponent, ItemComponent } from "./select.tsx";
import TextInput from "./text-input.tsx";
import { ConfirmDialog } from "./confirm-dialog.tsx";

type SubAgentManagerProps = {
  onSelectAgent: (agent: SubAgentData) => void;
  onBack: () => void;
  currentAgentId?: string;
};

type SubAgentManagerMode = 
  | { type: "list" }
  | { type: "create"; step: "name" | "description" | "prompt" | "tools"; name: string; description: string; systemPrompt: string; tools: string; }
  | { type: "edit"; agent: SubAgentData; field: "name" | "description" | "prompt" | "tools"; value: string; }
  | { type: "details"; agent: SubAgentData }
  | { type: "delete"; agent: SubAgentData }
  | { type: "import" };

export function SubAgentManagerComponent({ onSelectAgent, onBack, currentAgentId }: SubAgentManagerProps) {
  const [mode, setMode] = useState<SubAgentManagerMode>({ type: "list" });
  const [agents, setAgents] = useState<SubAgentData[]>([]);
  const [loading, setLoading] = useState(true);

  // Handle escape key to go back
  useInput((input, key) => {
    if (key.escape) {
      if (mode.type === "list") {
        onBack();
      } else {
        setMode({ type: "list" });
      }
    }
  });

  useEffect(() => {
    loadAgents();
  }, []);

  const loadAgents = async () => {
    setLoading(true);
    try {
      await subAgentManager.loadSubAgentsFromDirectory(); // Load from files
      const allAgents = await subAgentManager.listSubAgents();
      setAgents(allAgents);
    } catch (error) {
      console.error("Failed to load sub-agents:", error);
    } finally {
      setLoading(false);
    }
  };

  const handleCreateAgent = async (name: string, description: string, systemPrompt: string, toolsStr: string) => {
    try {
      const tools = toolsStr.split(',').map(t => t.trim()).filter(t => t.length > 0);
      const newAgent = await subAgentManager.createSubAgent({
        name,
        description,
        systemPrompt,
        tools,
        metadata: { createdBy: "user", createdAt: new Date().toISOString() }
      });
      await loadAgents();
      setMode({ type: "details", agent: newAgent });
    } catch (error) {
      console.error("Failed to create sub-agent:", error);
    }
  };

  const handleUpdateAgent = async (agent: SubAgentData, field: string, value: string) => {
    try {
      const updates: any = {};
      if (field === "name") updates.name = value;
      else if (field === "description") updates.description = value;
      else if (field === "prompt") updates.systemPrompt = value;
      else if (field === "tools") updates.tools = value.split(',').map(t => t.trim()).filter(t => t.length > 0);

      await subAgentManager.updateSubAgent(agent.agentId, updates);
      await loadAgents();
      setMode({ type: "list" });
    } catch (error) {
      console.error("Failed to update sub-agent:", error);
    }
  };

  const handleDeleteAgent = async (agent: SubAgentData) => {
    try {
      await subAgentManager.deleteSubAgent(agent.agentId);
      await loadAgents();
      setMode({ type: "list" });
    } catch (error) {
      console.error("Failed to delete sub-agent:", error);
    }
  };

  const handleToggleAgent = async (agent: SubAgentData) => {
    try {
      await subAgentManager.toggleSubAgent(agent.agentId);
      await loadAgents();
    } catch (error) {
      console.error("Failed to toggle sub-agent:", error);
    }
  };

  const handleCreateExamples = async () => {
    try {
      await subAgentManager.createExampleSubAgents();
      await loadAgents();
    } catch (error) {
      console.error("Failed to create example sub-agents:", error);
    }
  };

  if (loading) {
    return (
      <Box flexDirection="column" padding={1}>
        <Text>Loading sub-agents...</Text>
      </Box>
    );
  }

  // List mode - show all sub-agents
  if (mode.type === "list") {
    const menuItems = [
      { label: "🤖 Create New Sub-Agent", value: "create" },
      { label: "📥 Import from Files", value: "import" },
      ...(agents.length === 0 ? [{ label: "✨ Create Examples", value: "examples" }] : []),
      ...(agents.length > 0 ? [{ label: "─".repeat(40), value: "separator", disabled: true }] : []),
      ...agents.map(agent => ({
        label: `${agent.isActive ? "🟢" : "🔴"} ${agent.name}${agent.agentId === currentAgentId ? " (active)" : ""} - ${agent.tools.length} tools`,
        value: agent.agentId,
        agent,
      })),
    ];

    return (
      <Box flexDirection="column" padding={1}>
        <Text bold>🤖 Sub-Agent Manager</Text>
        <Text dimColor>
          {agents.length} sub-agents available ({agents.filter(a => a.isActive).length} active)
        </Text>
        <Text dimColor>
          Sub-agents stored in: ~/.config/octofriend/subagents/
        </Text>
        <Box marginTop={1}>
          <SelectInput
            items={menuItems.filter(item => item.value !== "separator" && !(item as any).disabled)}
            onSelect={(item: any) => {
              if (item.value === "create") {
                setMode({ type: "create", step: "name", name: "", description: "", systemPrompt: "", tools: "" });
              } else if (item.value === "import") {
                setMode({ type: "import" });
              } else if (item.value === "examples") {
                handleCreateExamples();
              } else {
                const agent = agents.find(a => a.agentId === item.value);
                if (agent) {
                  setMode({ type: "details", agent });
                }
              }
            }}
            indicatorComponent={IndicatorComponent}
            itemComponent={ItemComponent}
          />
          <Box marginTop={1}>
            <Text dimColor>Press Escape to go back</Text>
          </Box>
        </Box>
      </Box>
    );
  }

  // Create mode
  if (mode.type === "create") {
    if (mode.step === "name") {
      return (
        <Box flexDirection="column" padding={1}>
          <Text bold>🤖 Create Sub-Agent</Text>
          <Text>Enter agent name:</Text>
          <Box marginTop={1}>
            <TextInput
              placeholder="e.g., Code Reviewer, Documentation Writer..."
              value={mode.name}
              onChange={(value: string) => setMode({ ...mode, name: value })}
              onSubmit={() => {
                if (mode.name.trim()) {
                  setMode({ ...mode, step: "description" });
                }
              }}
            />
          </Box>
        </Box>
      );
    } else if (mode.step === "description") {
      return (
        <Box flexDirection="column" padding={1}>
          <Text bold>🤖 Create Sub-Agent</Text>
          <Text>Name: {mode.name}</Text>
          <Text>Enter description (optional):</Text>
          <Box marginTop={1}>
            <TextInput
              placeholder="Brief description of what this agent does..."
              value={mode.description}
              onChange={(value: string) => setMode({ ...mode, description: value })}
              onSubmit={() => {
                setMode({ ...mode, step: "prompt" });
              }}
            />
          </Box>
        </Box>
      );
    } else if (mode.step === "prompt") {
      return (
        <Box flexDirection="column" padding={1}>
          <Text bold>🤖 Create Sub-Agent</Text>
          <Text>Name: {mode.name}</Text>
          <Text>Enter system prompt:</Text>
          <Box marginTop={1}>
            <TextInput
              placeholder="You are a helpful assistant that..."
              value={mode.systemPrompt}
              onChange={(value: string) => setMode({ ...mode, systemPrompt: value })}
              onSubmit={() => {
                if (mode.systemPrompt.trim()) {
                  setMode({ ...mode, step: "tools" });
                }
              }}
            />
          </Box>
        </Box>
      );
    } else {
      return (
        <Box flexDirection="column" padding={1}>
          <Text bold>🤖 Create Sub-Agent</Text>
          <Text>Name: {mode.name}</Text>
          <Text>Enter available tools (comma-separated):</Text>
          <Box marginTop={1}>
            <TextInput
              placeholder="read, edit, create, shell, list"
              value={mode.tools}
              onChange={(value: string) => setMode({ ...mode, tools: value })}
              onSubmit={() => {
                if (mode.tools.trim()) {
                  handleCreateAgent(mode.name, mode.description, mode.systemPrompt, mode.tools);
                }
              }}
            />
          </Box>
          <Text dimColor>Available tools: read, edit, create, shell, list, fetch, mcp</Text>
        </Box>
      );
    }
  }

  // Details mode
  if (mode.type === "details") {
    const actionItems = [
      { label: "🚀 Use This Agent", value: "use" },
      { label: `${mode.agent.isActive ? "⏸️ Deactivate" : "▶️ Activate"}`, value: "toggle" },
      { label: "✏️ Edit Name", value: "edit-name" },
      { label: "📝 Edit Description", value: "edit-description" },
      { label: "🎯 Edit System Prompt", value: "edit-prompt" },
      { label: "🛠️ Edit Tools", value: "edit-tools" },
      { label: "🗑️ Delete Agent", value: "delete" },
      { label: "⬅️ Back to List", value: "back" },
    ];

    return (
      <Box flexDirection="column" padding={1}>
        <Text bold>🤖 {mode.agent.name}</Text>
        <Text dimColor>ID: {mode.agent.agentId}</Text>
        <Text dimColor>Status: {mode.agent.isActive ? "🟢 Active" : "🔴 Inactive"}</Text>
        {mode.agent.description && (
          <Text>Description: {mode.agent.description}</Text>
        )}
        <Text>Tools: {mode.agent.tools.join(", ")}</Text>
        <Text>System Prompt:</Text>
        <Box borderStyle="round" marginTop={1} marginBottom={1} padding={1}>
          <Text>{mode.agent.systemPrompt.slice(0, 200)}...</Text>
        </Box>
        <Box marginTop={1}>
          <SelectInput
            items={actionItems}
            onSelect={(item: any) => {
              if (item.value === "use") {
                onSelectAgent(mode.agent);
              } else if (item.value === "toggle") {
                handleToggleAgent(mode.agent);
                setMode({ type: "list" });
              } else if (item.value === "edit-name") {
                setMode({ type: "edit", agent: mode.agent, field: "name", value: mode.agent.name });
              } else if (item.value === "edit-description") {
                setMode({ type: "edit", agent: mode.agent, field: "description", value: mode.agent.description || "" });
              } else if (item.value === "edit-prompt") {
                setMode({ type: "edit", agent: mode.agent, field: "prompt", value: mode.agent.systemPrompt });
              } else if (item.value === "edit-tools") {
                setMode({ type: "edit", agent: mode.agent, field: "tools", value: mode.agent.tools.join(", ") });
              } else if (item.value === "delete") {
                setMode({ type: "delete", agent: mode.agent });
              } else if (item.value === "back") {
                setMode({ type: "list" });
              }
            }}
            indicatorComponent={IndicatorComponent}
            itemComponent={ItemComponent}
          />
        </Box>
      </Box>
    );
  }

  // Edit mode
  if (mode.type === "edit") {
    return (
      <Box flexDirection="column" padding={1}>
        <Text bold>✏️ Edit {mode.agent.name}</Text>
        <Text>Editing: {mode.field}</Text>
        <Box marginTop={1}>
          <TextInput
            placeholder={`Enter new ${mode.field}...`}
            value={mode.value}
            onChange={(value: string) => setMode({ ...mode, value })}
            onSubmit={() => {
              if (mode.value.trim()) {
                handleUpdateAgent(mode.agent, mode.field, mode.value);
              }
            }}
          />
        </Box>
      </Box>
    );
  }

  // Delete confirmation mode
  if (mode.type === "delete") {
    return (
      <Box flexDirection="column" padding={1}>
        <Text>Are you sure you want to delete "{mode.agent.name}"? This action cannot be undone.</Text>
        <ConfirmDialog
          confirmLabel="Delete"
          rejectLabel="Cancel"
          onConfirm={() => handleDeleteAgent(mode.agent)}
          onReject={() => setMode({ type: "list" })}
        />
      </Box>
    );
  }

  // Import mode
  if (mode.type === "import") {
    return (
      <Box flexDirection="column" padding={1}>
        <Text bold>📥 Import Sub-Agents</Text>
        <Text>Place JSON files in: ~/.config/octofriend/subagents/</Text>
        <Text>File format:</Text>
        <Box borderStyle="round" marginTop={1} marginBottom={1} padding={1}>
          <Text>{`{
  "name": "Agent Name",
  "description": "Description",
  "systemPrompt": "You are...",
  "tools": ["read", "edit", "shell"],
  "config": { "temperature": 0.1 }
}`}</Text>
        </Box>
        <Text dimColor>Press any key to scan for new files...</Text>
      </Box>
    );
  }

  return null;
}