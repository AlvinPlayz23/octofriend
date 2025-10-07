import { eq, desc } from "drizzle-orm";
import { db } from "../db/db.ts";
import { subAgentsTable } from "./schema/subagents-table.ts";
import crypto from "crypto";
import fs from "fs/promises";
import path from "path";
import os from "os";

export type SubAgentConfig = {
  name: string;
  description?: string;
  systemPrompt: string;
  tools: string[];
  config?: {
    temperature?: number;
    maxTokens?: number;
    model?: string;
    [key: string]: any;
  };
  metadata?: {
    author?: string;
    version?: string;
    tags?: string[];
    [key: string]: any;
  };
};

export type SubAgentData = {
  id: number;
  agentId: string;
  name: string;
  description?: string;
  systemPrompt: string;
  tools: string[];
  config?: Record<string, any>;
  isActive: boolean;
  createdAt: Date;
  updatedAt: Date;
  metadata?: Record<string, any>;
};

export type CreateSubAgentOptions = {
  name: string;
  description?: string;
  systemPrompt: string;
  tools: string[];
  config?: Record<string, any>;
  metadata?: Record<string, any>;
};

const SUBAGENTS_DIR = path.join(os.homedir(), ".config/octofriend/subagents");

export class SubAgentManager {
  /**
   * Ensure subagents directory exists
   */
  private async ensureSubAgentsDir(): Promise<void> {
    try {
      await fs.mkdir(SUBAGENTS_DIR, { recursive: true });
    } catch (error) {
      // Directory might already exist
    }
  }

  /**
   * Create a new sub-agent
   */
  async createSubAgent(options: CreateSubAgentOptions): Promise<SubAgentData> {
    const agentId = this.generateAgentId();
    
    const result = await db().insert(subAgentsTable).values({
      agentId,
      name: options.name,
      description: options.description,
      systemPrompt: options.systemPrompt,
      tools: JSON.stringify(options.tools),
      config: options.config ? JSON.stringify(options.config) : null,
      metadata: options.metadata ? JSON.stringify(options.metadata) : null,
    }).returning();

    const subAgent = this.mapDbRecordToSubAgentData(result[0]);
    
    // Also save as JSON file for easy editing
    await this.saveSubAgentToFile(subAgent);
    
    return subAgent;
  }

  /**
   * Load a sub-agent by agent ID
   */
  async loadSubAgent(agentId: string): Promise<SubAgentData | null> {
    const result = await db().query.subAgentsTable.findFirst({
      where: eq(subAgentsTable.agentId, agentId),
    });

    if (!result) return null;

    return this.mapDbRecordToSubAgentData(result);
  }

  /**
   * Update an existing sub-agent
   */
  async updateSubAgent(agentId: string, updates: Partial<CreateSubAgentOptions>): Promise<SubAgentData | null> {
    const updateData: any = {
      updatedAt: new Date(),
    };

    if (updates.name !== undefined) updateData.name = updates.name;
    if (updates.description !== undefined) updateData.description = updates.description;
    if (updates.systemPrompt !== undefined) updateData.systemPrompt = updates.systemPrompt;
    if (updates.tools !== undefined) updateData.tools = JSON.stringify(updates.tools);
    if (updates.config !== undefined) updateData.config = JSON.stringify(updates.config);
    if (updates.metadata !== undefined) updateData.metadata = JSON.stringify(updates.metadata);

    const result = await db().update(subAgentsTable)
      .set(updateData)
      .where(eq(subAgentsTable.agentId, agentId))
      .returning();

    if (result.length === 0) return null;

    const subAgent = this.mapDbRecordToSubAgentData(result[0]);
    
    // Update JSON file
    await this.saveSubAgentToFile(subAgent);
    
    return subAgent;
  }

  /**
   * Delete a sub-agent
   */
  async deleteSubAgent(agentId: string): Promise<boolean> {
    const result = await db().delete(subAgentsTable)
      .where(eq(subAgentsTable.agentId, agentId));

    if (result.changes > 0) {
      // Also delete JSON file
      await this.deleteSubAgentFile(agentId);
      return true;
    }
    return false;
  }

  /**
   * List all sub-agents
   */
  async listSubAgents(activeOnly = false): Promise<SubAgentData[]> {
    const results = await db().query.subAgentsTable.findMany({
      where: activeOnly ? eq(subAgentsTable.isActive, true) : undefined,
      orderBy: desc(subAgentsTable.updatedAt),
    });

    return results.map(this.mapDbRecordToSubAgentData);
  }

  /**
   * Search sub-agents by name or description
   */
  async searchSubAgents(query: string): Promise<SubAgentData[]> {
    const results = await db().query.subAgentsTable.findMany({
      where: (table, { or, like }) => or(
        like(table.name, `%${query}%`),
        like(table.description, `%${query}%`)
      ),
      orderBy: desc(subAgentsTable.updatedAt),
    });

    return results.map(this.mapDbRecordToSubAgentData);
  }

  /**
   * Toggle sub-agent active status
   */
  async toggleSubAgent(agentId: string): Promise<SubAgentData | null> {
    const current = await this.loadSubAgent(agentId);
    if (!current) return null;

    const result = await db().update(subAgentsTable)
      .set({ 
        isActive: !current.isActive,
        updatedAt: new Date()
      })
      .where(eq(subAgentsTable.agentId, agentId))
      .returning();

    if (result.length === 0) return null;

    return this.mapDbRecordToSubAgentData(result[0]);
  }

  /**
   * Import sub-agent from JSON file
   */
  async importSubAgentFromFile(filePath: string): Promise<SubAgentData> {
    const fileContent = await fs.readFile(filePath, 'utf8');
    const config: SubAgentConfig = JSON.parse(fileContent);

    return await this.createSubAgent({
      name: config.name,
      description: config.description,
      systemPrompt: config.systemPrompt,
      tools: config.tools,
      config: config.config,
      metadata: config.metadata,
    });
  }

  /**
   * Export sub-agent to JSON file
   */
  async exportSubAgentToFile(agentId: string, filePath: string): Promise<void> {
    const subAgent = await this.loadSubAgent(agentId);
    if (!subAgent) throw new Error(`Sub-agent ${agentId} not found`);

    const config: SubAgentConfig = {
      name: subAgent.name,
      description: subAgent.description,
      systemPrompt: subAgent.systemPrompt,
      tools: subAgent.tools,
      config: subAgent.config,
      metadata: subAgent.metadata,
    };

    await fs.writeFile(filePath, JSON.stringify(config, null, 2), 'utf8');
  }

  /**
   * Load sub-agents from directory
   */
  async loadSubAgentsFromDirectory(dirPath: string = SUBAGENTS_DIR): Promise<SubAgentData[]> {
    await this.ensureSubAgentsDir();
    
    try {
      const files = await fs.readdir(dirPath);
      const jsonFiles = files.filter(file => file.endsWith('.json'));
      
      const subAgents: SubAgentData[] = [];
      
      for (const file of jsonFiles) {
        try {
          const filePath = path.join(dirPath, file);
          const agentId = path.basename(file, '.json');
          
          // Check if agent already exists in DB
          const existing = await this.loadSubAgent(agentId);
          if (!existing) {
            const imported = await this.importSubAgentFromFile(filePath);
            subAgents.push(imported);
          }
        } catch (error) {
          console.error(`Failed to load sub-agent from ${file}:`, error);
        }
      }
      
      return subAgents;
    } catch (error) {
      return [];
    }
  }

  /**
   * Create example sub-agents
   */
  async createExampleSubAgents(): Promise<SubAgentData[]> {
    const examples = [
      {
        name: "Code Reviewer",
        description: "Reviews code for bugs, style, and best practices",
        systemPrompt: "You are a meticulous code reviewer. Analyze code for:\n- Bugs and logical errors\n- Code style and formatting\n- Performance issues\n- Security vulnerabilities\n- Best practices\n- Documentation quality\n\nProvide constructive feedback with specific suggestions for improvement.",
        tools: ["read", "list", "shell"],
        config: { temperature: 0.1, maxTokens: 2000 },
        metadata: { author: "OCTOFRIEND", version: "1.0", tags: ["code", "review", "quality"] }
      },
      {
        name: "Documentation Writer",
        description: "Creates and maintains project documentation",
        systemPrompt: "You are a technical documentation specialist. Your role is to:\n- Create clear, comprehensive documentation\n- Write API documentation and guides\n- Maintain README files and wikis\n- Ensure documentation is up-to-date\n- Use proper markdown formatting\n- Include code examples and usage patterns",
        tools: ["read", "edit", "create", "list"],
        config: { temperature: 0.3, maxTokens: 3000 },
        metadata: { author: "OCTOFRIEND", version: "1.0", tags: ["documentation", "writing", "markdown"] }
      },
      {
        name: "Test Engineer",
        description: "Writes and maintains automated tests",
        systemPrompt: "You are a test automation engineer. Focus on:\n- Writing comprehensive unit tests\n- Creating integration tests\n- Developing end-to-end test scenarios\n- Test data management\n- Identifying edge cases\n- Ensuring good test coverage\n- Following testing best practices",
        tools: ["read", "edit", "create", "shell", "list"],
        config: { temperature: 0.2, maxTokens: 2500 },
        metadata: { author: "OCTOFRIEND", version: "1.0", tags: ["testing", "automation", "qa"] }
      },
      {
        name: "Bug Hunter",
        description: "Investigates and fixes bugs in codebases",
        systemPrompt: "You are a bug investigation specialist. Your approach:\n- Systematically analyze error reports\n- Trace through code to find root causes\n- Reproduce bugs reliably\n- Provide clear explanations of issues\n- Suggest targeted fixes\n- Consider edge cases and side effects\n- Document findings thoroughly",
        tools: ["read", "edit", "shell", "list"],
        config: { temperature: 0.1, maxTokens: 2000 },
        metadata: { author: "OCTOFRIEND", version: "1.0", tags: ["debugging", "analysis", "troubleshooting"] }
      }
    ];

    const created: SubAgentData[] = [];
    for (const example of examples) {
      try {
        const subAgent = await this.createSubAgent(example);
        created.push(subAgent);
      } catch (error) {
        console.error(`Failed to create example sub-agent ${example.name}:`, error);
      }
    }

    return created;
  }

  private generateAgentId(): string {
    return crypto.randomBytes(8).toString('hex');
  }

  private async saveSubAgentToFile(subAgent: SubAgentData): Promise<void> {
    await this.ensureSubAgentsDir();
    
    const config: SubAgentConfig = {
      name: subAgent.name,
      description: subAgent.description,
      systemPrompt: subAgent.systemPrompt,
      tools: subAgent.tools,
      config: subAgent.config,
      metadata: subAgent.metadata,
    };

    const filePath = path.join(SUBAGENTS_DIR, `${subAgent.agentId}.json`);
    await fs.writeFile(filePath, JSON.stringify(config, null, 2), 'utf8');
  }

  private async deleteSubAgentFile(agentId: string): Promise<void> {
    try {
      const filePath = path.join(SUBAGENTS_DIR, `${agentId}.json`);
      await fs.unlink(filePath);
    } catch (error) {
      // File might not exist
    }
  }

  private mapDbRecordToSubAgentData(record: any): SubAgentData {
    return {
      id: record.id,
      agentId: record.agentId,
      name: record.name,
      description: record.description || undefined,
      systemPrompt: record.systemPrompt,
      tools: JSON.parse(record.tools || '[]'),
      config: record.config ? JSON.parse(record.config) : undefined,
      isActive: record.isActive,
      createdAt: new Date(record.createdAt),
      updatedAt: new Date(record.updatedAt),
      metadata: record.metadata ? JSON.parse(record.metadata) : undefined,
    };
  }
}

// Export singleton instance
export const subAgentManager = new SubAgentManager();

// Export for testing
export const _exportedForTest = { SubAgentManager };