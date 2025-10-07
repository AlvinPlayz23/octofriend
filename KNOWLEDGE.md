# OCTOFRIEND-CLI Knowledge Base

## Project Overview

### Mission Statement
OCTOFRIEND-CLI (Octo) is a small, helpful, zero-telemetry, cephalopod-flavored coding assistant designed to be your friendly development companion. Octo works with any OpenAI-compatible or Anthropic-compatible LLM API and allows switching models mid-conversation when a particular model gets stuck.

### Core Philosophy
- **Zero telemetry**: Your code stays yours
- **Multi-LLM support**: Switch models at will during conversations
- **Autofix capabilities**: Uses custom-trained models to handle tool call and code edit failures
- **Human-first codebase**: Meant to be a helper, not a completely hands-free author
- **Thinking token management**: Carefully manages thinking tokens for optimal performance with reasoning models

## Technical Architecture

### Core Technologies
- **TypeScript**: Primary language with strict type checking
- **React + Ink**: Terminal UI framework for rich console interfaces
- **SQLite + Drizzle ORM**: Local database for persistence
- **Zustand**: State management for UI components
- **Commander.js**: CLI argument parsing and command structure
- **Node.js**: Runtime environment (requires Node.js >=16)

### Key Architectural Decisions

#### Transport Layer
The project uses a **Transport** abstraction (`source/transports/`) that allows Octo to work in different environments:
- **LocalTransport**: Direct filesystem and shell access on the host machine
- **DockerTransport**: Sandboxed execution inside Docker containers
- **Future**: SSH transport for remote execution (planned)

#### Tool System
Tools are the core interaction mechanism (`source/tools/`):
- **Declarative schema**: Each tool defines its schema using the `structural` library
- **Validation**: Tools validate inputs before execution
- **Autofix integration**: Failed tool calls can be automatically corrected
- **Confirmation system**: Tools can be skipped for confirmation (read, list, fetch are auto-approved)

#### History Management
Conversation state is managed through a typed history system (`source/history.ts`):
- **Sequence IDs**: Monotonic IDs for tracking message order
- **Rich message types**: User, assistant, tool calls, tool outputs, errors, notifications
- **Token tracking**: Monitors input/output token usage across models

### Database Schema
Uses SQLite with Drizzle ORM for:
- **Input history**: Command history with auto-truncation
- **Update notifications**: In-app update tracking
- **Sessions**: (New feature) Conversation persistence

## Development Guidelines

### Code Standards

#### TypeScript Preferences
```typescript
// Prefer type aliases over interfaces unless implementing
type UserConfig = {
  name: string;
  models: ModelConfig[];
};

// Instead of:
interface UserConfig {
  name: string;
  models: ModelConfig[];
}
```

#### File Organization
- **Tools**: `source/tools/tool-defs/` - Each tool in its own file
- **Components**: `source/components/` - React components for UI
- **Database**: `source/db/` - Schema and migration files
- **Transports**: `source/transports/` - Execution environment abstractions

#### Error Handling
The project uses structured error types:
- **ToolError**: Tool execution failures
- **PaymentError**: Billing/quota issues
- **RateLimitError**: API rate limiting
- **CommandFailedError**: Shell command failures

### Testing Guidelines

#### Test Structure
- Use Vitest for testing (`vitest.config.ts`)
- Tests should be co-located with source files (`.test.ts` suffix)
- Use Ink's testing library for UI component tests

#### Test Commands
```bash
npm run test        # Run tests in watch mode
npm run test:run    # Run tests once
```

### Build Process

#### Development Workflow
```bash
npm install         # Install dependencies
npm run dev         # TypeScript watch mode
npm run exec        # Build and run in one command
npm run build       # Production build to dist/
```

#### Important Notes
- **Build time**: Can take up to 20 seconds - ensure adequate timeouts
- **Type checking**: Strict TypeScript with comprehensive checks enabled
- **Output**: Compiled to `dist/` directory with declarations

## Platform Compatibility

### Current Status
- **Primary targets**: Linux and macOS
- **Windows**: Works with Git Bash or WSL (hardcoded `shell: "bash"` in LocalTransport)
- **Docker**: Full support for containerized execution

### Shell Execution
The system currently assumes POSIX-compliant shell environments:
- Uses `/bin/sh` for tool execution
- Hardcoded `bash` shell in `spawn()` calls
- **Windows users**: Require Git Bash, WSL, or similar POSIX environment

## Configuration System

### Config File Location
- **Primary**: `~/.config/octofriend/octofriend.json5`
- **Keys**: `~/.config/octofriend/keys.json5`
- **Global rules**: `~/.config/octofriend/OCTO.md`

### Configuration Schema
```typescript
type Config = {
  yourName: string;
  models: ModelConfig[];
  diffApply?: AutofixConfig;    // Custom diff-apply model
  fixJson?: AutofixConfig;      // Custom JSON-fix model
  mcpServers?: McpServerConfig; // MCP server connections
};
```

### Model Configuration
```typescript
type ModelConfig = {
  type?: "standard" | "openai-responses" | "anthropic";
  nickname: string;
  baseUrl: string;
  apiEnvVar?: string;
  model: string;
  context: number;
  reasoning?: "low" | "medium" | "high"; // For thinking models
};
```

## MCP (Model Context Protocol) Integration

### Server Configuration
```json5
mcpServers: {
  linear: {
    command: "npx",
    args: ["-y", "mcp-remote", "https://mcp.linear.app/sse"],
    env: { "CUSTOM_VAR": "value" } // Optional environment variables
  }
}
```

### Connection Management
- **Auto-connect**: All MCP servers connect on startup
- **Caching**: Client connections are cached for performance
- **Cleanup**: Servers automatically shut down on exit

## Docker Integration

### Supported Modes
1. **Connect to existing container**: `octo docker connect container-name`
2. **Launch new container**: `octo docker run -- <docker-args>`

### Execution Environment
- **Filesystem operations**: Execute inside container
- **MCP servers**: Continue to run on host machine
- **HTTP requests**: Made from host machine (not container)

## Available Tools

### Core Tools
- **read**: Read file contents (UTF-8)
- **list**: Directory listing with file type detection
- **shell**: Execute shell commands (POSIX-compliant)
- **edit**: File editing with diff application
- **create**: Create new files and directories
- **fetch**: HTTP requests and URL downloads
- **mcp**: Dynamic MCP server tool calls

### Tool Confirmation System
Auto-approved tools (no confirmation needed):
- `read`, `list`, `fetch`

All other tools require user confirmation unless `--unchained` mode is used.

## Common Development Pitfalls

### Shell Command Issues
- **Platform assumptions**: Code assumes bash/POSIX shell availability
- **Interactive commands**: Shell tool doesn't support interactive commands (no PTY)
- **Command timeouts**: Be generous with timeout values

### File Path Handling
- **Absolute paths**: Always resolve to absolute paths for consistency
- **File tracking**: Use the file tracker system to monitor changes
- **Cross-platform**: Be aware of path separator differences

### State Management
- **Zustand store**: All UI state goes through the central store
- **History immutability**: Always append to history, never mutate
- **Sequence IDs**: Use `sequenceId()` for all history items

### Type Safety
- **Structural validation**: Use `structural` library for runtime type checking
- **Tool schemas**: All tools must define precise schemas
- **Config validation**: Configuration is strictly typed and validated

## Testing Strategy

### Unit Tests
- **Tool validation**: Test tool schemas and validation logic
- **Utility functions**: Test pure functions in isolation
- **Error handling**: Test error cases and edge conditions

### Integration Tests
- **Tool execution**: Test tools against real filesystem/shell
- **Transport layer**: Test different execution environments
- **Config loading**: Test configuration parsing and validation

### UI Tests
- **Ink components**: Use ink-testing-library for component tests
- **User interactions**: Test menu navigation and input handling
- **State transitions**: Test mode changes and history updates

## Performance Considerations

### Token Management
- **Thinking tokens**: Carefully managed for reasoning models
- **Context limits**: Respect model context windows
- **Token counting**: Track usage across conversations

### Database Operations
- **Connection pooling**: SQLite connections are pooled
- **Migration strategy**: Use Drizzle migrations for schema changes
- **Cleanup**: Auto-truncate old history entries

### UI Responsiveness
- **Debounced updates**: Token streaming is debounced for performance
- **Async operations**: Long operations use AbortController for cancellation
- **Progress indication**: Show progress for long-running operations

## Extension Points

### Adding New Tools
1. Create tool file in `source/tools/tool-defs/`
2. Define schema using `structural` library
3. Implement `validate` and `run` methods
4. Export from `source/tools/tool-defs/index.ts`

### Adding New Transports
1. Implement `Transport` interface
2. Handle all required methods (shell, filesystem operations)
3. Add to CLI command structure

### Adding New Providers
1. Add provider config to `source/providers.ts`
2. Implement any provider-specific handling
3. Test connection and token handling

## Debugging and Troubleshooting

### Verbose Mode
```bash
OCTO_VERBOSE=1 octofriend
```
Shows underlying error messages and API details.

### Common Issues
1. **Bash not found**: Install Git Bash or use WSL on Windows
2. **API key issues**: Check environment variables and provider setup
3. **File permission errors**: Ensure proper filesystem permissions
4. **Docker connectivity**: Verify Docker daemon is running

### Log Locations
- **Database**: `~/.config/octofriend/` directory
- **Error output**: stderr when `OCTO_VERBOSE` is set
- **Token usage**: Displayed on exit

## Future Development Priorities

Based on `TODO.md`:
1. **Git integration**: Automatic git repo awareness
2. **Gemini API support**: Complete API compatibility
3. **SSH transport**: Remote server execution
4. **Enhanced error handling**: Better payment/auth error reporting
5. **Desktop notifications**: Background operation alerts
6. **Type safety improvements**: Link tool calls to outputs in history

## Contributing Guidelines

### Code Review Checklist
- [ ] TypeScript strict mode compliance
- [ ] Proper error handling with structured types
- [ ] Tool schema validation
- [ ] Cross-platform compatibility considerations
- [ ] Test coverage for new functionality
- [ ] Documentation updates for new features

### Commit Message Format
Follow conventional commit style:
- `feat:` New features
- `fix:` Bug fixes  
- `refactor:` Code restructuring
- `docs:` Documentation updates
- `test:` Test additions/modifications

## Links and Resources

- **Repository**: https://github.com/synthetic-lab/octofriend
- **Custom Models**: 
  - [Diff-apply model](https://huggingface.co/syntheticlab/diff-apply)
  - [Fix-JSON model](https://huggingface.co/syntheticlab/fix-json)
- **Recommended Provider**: [Synthetic](https://synthetic.new) for privacy-focused LLM usage
- **MCP Specification**: Model Context Protocol documentation
- **Ink Documentation**: Terminal UI framework docs