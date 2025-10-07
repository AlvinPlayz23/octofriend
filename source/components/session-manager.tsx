import React, { useState, useEffect } from "react";
import { Box, Text, useInput } from "ink";
import { SessionData, sessionManager } from "../sessions/index.ts";
import SelectInput from "./ink/select-input.tsx";
import { IndicatorComponent, ItemComponent } from "./select.tsx";
import TextInput from "./text-input.tsx";
import { ConfirmDialog } from "./confirm-dialog.tsx";

type SessionManagerProps = {
  onLoadSession: (session: SessionData) => void;
  onBack: () => void;
  currentSessionId?: string;
};

type SessionManagerMode = 
  | { type: "list" }
  | { type: "search"; query: string }
  | { type: "create"; name: string; description: string; step: "name" | "description" }
  | { type: "delete"; session: SessionData }
  | { type: "rename"; session: SessionData; newName: string }
  | { type: "merge"; selectedSessions: SessionData[]; targetSession?: SessionData; newName: string }
  | { type: "session-actions"; session: SessionData };

export function SessionManagerComponent({ onLoadSession, onBack, currentSessionId }: SessionManagerProps) {
  const [mode, setMode] = useState<SessionManagerMode>({ type: "list" });
  const [sessions, setSessions] = useState<SessionData[]>([]);
  const [stats, setStats] = useState<{ totalSessions: number; recentSessions: number } | null>(null);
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
    // Handle Ctrl+R for rename in list mode
    if (key.ctrl && input === 'r' && mode.type === "list" && sessions.length > 0) {
      setMode({ type: "rename", session: sessions[0], newName: sessions[0].name });
    }
    // Handle Ctrl+M for merge in list mode  
    if (key.ctrl && input === 'm' && mode.type === "list" && sessions.length > 1) {
      setMode({ type: "merge", selectedSessions: [], newName: "" });
    }
  });

  useEffect(() => {
    loadSessions();
    loadStats();
  }, []);

  const loadSessions = async () => {
    setLoading(true);
    try {
      const allSessions = await sessionManager.listSessions();
      setSessions(allSessions);
    } catch (error) {
      console.error("Failed to load sessions:", error);
    } finally {
      setLoading(false);
    }
  };

  const loadStats = async () => {
    try {
      const sessionStats = await sessionManager.getSessionStats();
      setStats(sessionStats);
    } catch (error) {
      console.error("Failed to load session stats:", error);
    }
  };

  const handleSearch = async (query: string) => {
    if (!query.trim()) {
      await loadSessions();
      return;
    }

    try {
      const searchResults = await sessionManager.searchSessions(query);
      setSessions(searchResults);
    } catch (error) {
      console.error("Failed to search sessions:", error);
    }
  };

  const handleCreateSession = async (name: string, description: string) => {
    try {
      const newSession = await sessionManager.createSession({
        name,
        description,
        history: [],
      });
      onLoadSession(newSession);
    } catch (error) {
      console.error("Failed to create session:", error);
    }
  };

  const handleDeleteSession = async (session: SessionData) => {
    try {
      await sessionManager.deleteSession(session.sessionId);
      await loadSessions();
      await loadStats();
      setMode({ type: "list" });
    } catch (error) {
      console.error("Failed to delete session:", error);
    }
  };

  const handleRenameSession = async (session: SessionData, newName: string) => {
    try {
      await sessionManager.renameSession(session.sessionId, newName);
      await loadSessions();
      setMode({ type: "list" });
    } catch (error) {
      console.error("Failed to rename session:", error);
    }
  };

  const handleMergeSessions = async (targetSession: SessionData, sourceSessions: SessionData[], newName: string) => {
    try {
      const sourceIds = sourceSessions.map(s => s.sessionId);
      await sessionManager.mergeSessions(targetSession.sessionId, sourceIds, newName);
      await loadSessions();
      await loadStats();
      setMode({ type: "list" });
    } catch (error) {
      console.error("Failed to merge sessions:", error);
    }
  };

  const handleDuplicateSession = async (session: SessionData) => {
    try {
      await sessionManager.duplicateSession(session.sessionId);
      await loadSessions();
      await loadStats();
    } catch (error) {
      console.error("Failed to duplicate session:", error);
    }
  };

  const formatDate = (date: Date) => {
    const now = new Date();
    const diffTime = now.getTime() - date.getTime();
    const diffDays = Math.floor(diffTime / (1000 * 60 * 60 * 24));

    if (diffDays === 0) {
      return `Today ${date.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}`;
    } else if (diffDays === 1) {
      return `Yesterday ${date.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}`;
    } else if (diffDays < 7) {
      return `${diffDays} days ago`;
    } else {
      return date.toLocaleDateString();
    }
  };

  if (loading) {
    return (
      <Box flexDirection="column" padding={1}>
        <Text>Loading sessions...</Text>
      </Box>
    );
  }

  // List mode - show all sessions
  if (mode.type === "list") {
    const menuItems = [
      { label: "🆕 Create New Session", value: "create" },
      { label: "🔍 Search Sessions", value: "search" },
      { label: "🔗 Merge Sessions", value: "merge", disabled: sessions.length < 2 },
      ...(sessions.length > 0 ? [{ label: "─".repeat(40), value: "separator", disabled: true }] : []),
      ...sessions.map(session => ({
        label: `${session.sessionId === currentSessionId ? "📍 " : ""}${session.name}${session.description ? ` - ${session.description.slice(0, 30)}...` : ""} (${formatDate(session.updatedAt)})`,
        value: session.sessionId,
        session,
      })),
    ];

    return (
      <Box flexDirection="column" padding={1}>
        <Text bold>📚 Session Manager</Text>
        {stats && (
          <Text dimColor>
            {stats.totalSessions} total sessions, {stats.recentSessions} active this week
          </Text>
        )}
        <Box marginTop={1}>
          <SelectInput
            items={menuItems.filter(item => item.value !== "separator")}
            onSelect={(item: any) => {
              if (item.value === "create") {
                setMode({ type: "create", name: "", description: "", step: "name" });
              } else if (item.value === "search") {
                setMode({ type: "search", query: "" });
              } else {
                const session = sessions.find(s => s.sessionId === item.value);
                if (session) {
                  onLoadSession(session);
                }
              }
            }}
            indicatorComponent={IndicatorComponent}
            itemComponent={ItemComponent}
          />
          <Box marginTop={1}>
            <Text>Press Escape to go back</Text>
          </Box>
        </Box>
      </Box>
    );
  }

  // Search mode
  if (mode.type === "search") {
    return (
      <Box flexDirection="column" padding={1}>
        <Text bold>🔍 Search Sessions</Text>
        <Box marginTop={1}>
          <TextInput
            placeholder="Enter search query..."
            value={mode.query}
            onChange={(value: string) => {
              setMode({ type: "search", query: value });
              handleSearch(value);
            }}
            onSubmit={() => setMode({ type: "list" })}
          />
        </Box>
        <Box marginTop={1}>
          <Text dimColor>Press Enter to go back, type to search</Text>
        </Box>
        {sessions.length > 0 && (
          <Box marginTop={1} flexDirection="column">
            <Text>Search Results:</Text>
            {sessions.slice(0, 10).map(session => (
              <Box key={session.sessionId} marginTop={1}>
                <Text>• {session.name} - {formatDate(session.updatedAt)}</Text>
              </Box>
            ))}
          </Box>
        )}
      </Box>
    );
  }

  // Create mode
  if (mode.type === "create") {
    if (mode.step === "name") {
      return (
        <Box flexDirection="column" padding={1}>
          <Text bold>🆕 Create New Session</Text>
          <Text>Enter session name:</Text>
          <Box marginTop={1}>
            <TextInput
              placeholder="My coding session..."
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
    } else {
      return (
        <Box flexDirection="column" padding={1}>
          <Text bold>🆕 Create New Session</Text>
          <Text>Session name: {mode.name}</Text>
          <Text>Enter description (optional):</Text>
          <Box marginTop={1}>
            <TextInput
              placeholder="Description of what you're working on..."
              value={mode.description}
              onChange={(value: string) => setMode({ ...mode, description: value })}
              onSubmit={() => {
                handleCreateSession(mode.name, mode.description);
              }}
            />
          </Box>
          <Text dimColor>Press Enter to create session</Text>
        </Box>
      );
    }
  }

  // Delete confirmation mode
  if (mode.type === "delete") {
    return (
      <Box flexDirection="column" padding={1}>
        <Text>Are you sure you want to delete "{mode.session.name}"? This action cannot be undone.</Text>
        <ConfirmDialog
          confirmLabel="Delete"
          rejectLabel="Cancel"
          onConfirm={() => handleDeleteSession(mode.session)}
          onReject={() => setMode({ type: "list" })}
        />
      </Box>
    );
  }

  // Rename mode
  if (mode.type === "rename") {
    return (
      <Box flexDirection="column" padding={1}>
        <Text bold>✏️ Rename Session</Text>
        <Text>Current name: {mode.session.name}</Text>
        <Text>Enter new name:</Text>
        <Box marginTop={1}>
          <TextInput
            placeholder="New session name..."
            value={mode.newName}
            onChange={(value: string) => setMode({ ...mode, newName: value })}
            onSubmit={() => {
              if (mode.newName.trim()) {
                handleRenameSession(mode.session, mode.newName);
              }
            }}
          />
        </Box>
      </Box>
    );
  }

  // Session actions mode - show options for a specific session
  if (mode.type === "session-actions") {
    const actionItems = [
      { label: "📂 Load Session", value: "load" },
      { label: "✏️ Rename Session", value: "rename" },
      { label: "📋 Duplicate Session", value: "duplicate" },
      { label: "🗑️ Delete Session", value: "delete" },
      { label: "⬅️ Back to List", value: "back" },
    ];

    return (
      <Box flexDirection="column" padding={1}>
        <Text bold>Session: {mode.session.name}</Text>
        <Text dimColor>
          Created: {formatDate(mode.session.createdAt)} | Messages: {mode.session.history.length}
        </Text>
        {mode.session.description && (
          <Text dimColor>Description: {mode.session.description}</Text>
        )}
        <Box marginTop={1}>
          <SelectInput
            items={actionItems}
            onSelect={(item: any) => {
              if (item.value === "load") {
                onLoadSession(mode.session);
              } else if (item.value === "rename") {
                setMode({ type: "rename", session: mode.session, newName: mode.session.name });
              } else if (item.value === "duplicate") {
                handleDuplicateSession(mode.session);
                setMode({ type: "list" });
              } else if (item.value === "delete") {
                setMode({ type: "delete", session: mode.session });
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

  // Merge sessions mode
  if (mode.type === "merge") {
    const availableSessions = sessions.filter(s => !mode.selectedSessions.includes(s));
    
    if (mode.selectedSessions.length === 0) {
      // Select sessions to merge
      return (
        <Box flexDirection="column" padding={1}>
          <Text bold>🔗 Merge Sessions</Text>
          <Text>Select sessions to merge (select multiple, then target):</Text>
          <Box marginTop={1}>
            <SelectInput
              items={[
                ...sessions.map(session => ({
                  label: `${session.name} (${session.history.length} messages)`,
                  value: session.sessionId,
                  session,
                })),
                { label: "⬅️ Back to List", value: "back" },
              ]}
              onSelect={(item: any) => {
                if (item.value === "back") {
                  setMode({ type: "list" });
                } else {
                  const session = sessions.find(s => s.sessionId === item.value);
                  if (session) {
                    setMode({
                      ...mode,
                      selectedSessions: [...mode.selectedSessions, session],
                    });
                  }
                }
              }}
              indicatorComponent={IndicatorComponent}
              itemComponent={ItemComponent}
            />
          </Box>
          <Text dimColor>Press Escape to cancel</Text>
        </Box>
      );
    } else if (!mode.targetSession) {
      // Select target session
      return (
        <Box flexDirection="column" padding={1}>
          <Text bold>🔗 Merge Sessions</Text>
          <Text>Selected sessions to merge: {mode.selectedSessions.map(s => s.name).join(', ')}</Text>
          <Text>Select target session (sessions will be merged into this one):</Text>
          <Box marginTop={1}>
            <SelectInput
              items={[
                ...mode.selectedSessions.map(session => ({
                  label: `➤ ${session.name} (${session.history.length} messages)`,
                  value: session.sessionId,
                  session,
                })),
                { label: "⬅️ Back", value: "back" },
              ]}
              onSelect={(item: any) => {
                if (item.value === "back") {
                  setMode({ ...mode, selectedSessions: [] });
                } else {
                  const targetSession = mode.selectedSessions.find(s => s.sessionId === item.value);
                  if (targetSession) {
                    const sourceSessions = mode.selectedSessions.filter(s => s !== targetSession);
                    setMode({
                      ...mode,
                      targetSession,
                      selectedSessions: sourceSessions,
                    });
                  }
                }
              }}
              indicatorComponent={IndicatorComponent}
              itemComponent={ItemComponent}
            />
          </Box>
        </Box>
      );
    } else {
      // Enter new name for merged session
      return (
        <Box flexDirection="column" padding={1}>
          <Text bold>🔗 Merge Sessions</Text>
          <Text>Target: {mode.targetSession.name}</Text>
          <Text>Merging: {mode.selectedSessions.map(s => s.name).join(', ')}</Text>
          <Text>Enter name for merged session:</Text>
          <Box marginTop={1}>
            <TextInput
              placeholder={`${mode.targetSession.name} (merged)`}
              value={mode.newName}
              onChange={(value: string) => setMode({ ...mode, newName: value })}
              onSubmit={() => {
                const finalName = mode.newName.trim() || `${mode.targetSession!.name} (merged)`;
                handleMergeSessions(mode.targetSession!, mode.selectedSessions, finalName);
              }}
            />
          </Box>
          <Text dimColor>Press Enter to merge sessions</Text>
        </Box>
      );
    }
  }

  return null;
}