import { eq, desc } from "drizzle-orm";
import { db } from "../db/db.ts";
import { sessionsTable } from "./schema/sessions-table.ts";
import { HistoryItem } from "../history.ts";
import crypto from "crypto";

export type SessionData = {
  id: number;
  sessionId: string;
  name: string;
  description?: string;
  createdAt: Date;
  updatedAt: Date;
  history: HistoryItem[];
  modelOverride?: string;
  metadata?: Record<string, any>;
};

export type CreateSessionOptions = {
  name: string;
  description?: string;
  history: HistoryItem[];
  modelOverride?: string;
  metadata?: Record<string, any>;
};

export type UpdateSessionOptions = {
  name?: string;
  description?: string;
  history?: HistoryItem[];
  modelOverride?: string;
  metadata?: Record<string, any>;
};

export class SessionManager {
  /**
   * Create a new session
   */
  async createSession(options: CreateSessionOptions): Promise<SessionData> {
    const sessionId = this.generateSessionId();
    
    const result = await db().insert(sessionsTable).values({
      sessionId,
      name: options.name,
      description: options.description,
      history: JSON.stringify(options.history.map(item => ({
        ...item,
        id: item.id.toString(), // Convert BigInt to string for storage
      }))),
      modelOverride: options.modelOverride,
      metadata: options.metadata ? JSON.stringify(options.metadata) : null,
    }).returning();

    return this.mapDbRecordToSessionData(result[0]);
  }

  /**
   * Load a session by session ID
   */
  async loadSession(sessionId: string): Promise<SessionData | null> {
    const result = await db().query.sessionsTable.findFirst({
      where: eq(sessionsTable.sessionId, sessionId),
    });

    if (!result) return null;

    return this.mapDbRecordToSessionData(result);
  }

  /**
   * Update an existing session
   */
  async updateSession(sessionId: string, updates: UpdateSessionOptions): Promise<SessionData | null> {
    const updateData: any = {
      updatedAt: new Date(),
    };

    if (updates.name !== undefined) updateData.name = updates.name;
    if (updates.description !== undefined) updateData.description = updates.description;
    if (updates.history !== undefined) updateData.history = JSON.stringify(updates.history.map(item => ({
      ...item,
      id: item.id.toString(), // Convert BigInt to string for storage
    })));
    if (updates.modelOverride !== undefined) updateData.modelOverride = updates.modelOverride;
    if (updates.metadata !== undefined) updateData.metadata = JSON.stringify(updates.metadata);

    const result = await db().update(sessionsTable)
      .set(updateData)
      .where(eq(sessionsTable.sessionId, sessionId))
      .returning();

    if (result.length === 0) return null;

    return this.mapDbRecordToSessionData(result[0]);
  }

  /**
   * Delete a session
   */
  async deleteSession(sessionId: string): Promise<boolean> {
    const result = await db().delete(sessionsTable)
      .where(eq(sessionsTable.sessionId, sessionId));

    return result.changes > 0;
  }

  /**
   * List all sessions, ordered by most recently updated
   */
  async listSessions(limit = 50): Promise<SessionData[]> {
    const results = await db().query.sessionsTable.findMany({
      orderBy: desc(sessionsTable.updatedAt),
      limit,
    });

    return results.map(this.mapDbRecordToSessionData);
  }

  /**
   * Search sessions by name or description
   */
  async searchSessions(query: string, limit = 20): Promise<SessionData[]> {
    const results = await db().query.sessionsTable.findMany({
      where: (table, { or, like }) => or(
        like(table.name, `%${query}%`),
        like(table.description, `%${query}%`)
      ),
      orderBy: desc(sessionsTable.updatedAt),
      limit,
    });

    return results.map(this.mapDbRecordToSessionData);
  }

  /**
   * Get session statistics
   */
  async getSessionStats(): Promise<{
    totalSessions: number;
    recentSessions: number; // Last 7 days
  }> {
    const allSessions = await db().query.sessionsTable.findMany();
    const sevenDaysAgo = new Date(Date.now() - 7 * 24 * 60 * 60 * 1000);
    
    const recentSessions = allSessions.filter(
      session => new Date(session.updatedAt) > sevenDaysAgo
    );

    return {
      totalSessions: allSessions.length,
      recentSessions: recentSessions.length,
    };
  }

  /**
   * Rename a session
   */
  async renameSession(sessionId: string, newName: string): Promise<SessionData | null> {
    return await this.updateSession(sessionId, { name: newName });
  }

  /**
   * Merge multiple sessions into one
   */
  async mergeSessions(targetSessionId: string, sourceSessionIds: string[], newName?: string): Promise<SessionData | null> {
    const targetSession = await this.loadSession(targetSessionId);
    if (!targetSession) return null;

    const sourceSessions = await Promise.all(
      sourceSessionIds.map(id => this.loadSession(id))
    );

    // Filter out null sessions
    const validSourceSessions = sourceSessions.filter(s => s !== null) as SessionData[];
    if (validSourceSessions.length === 0) return targetSession;

    // Combine all histories, sorted by timestamp
    const allHistoryItems = [
      ...targetSession.history,
      ...validSourceSessions.flatMap(s => s.history)
    ].sort((a, b) => Number(a.id) - Number(b.id));

    // Create merged description
    const sessionNames = [targetSession.name, ...validSourceSessions.map(s => s.name)];
    const mergedDescription = `Merged from: ${sessionNames.join(', ')}`;

    // Update target session with merged content
    const updatedSession = await this.updateSession(targetSessionId, {
      name: newName || `${targetSession.name} (merged)`,
      description: mergedDescription,
      history: allHistoryItems,
      metadata: {
        ...targetSession.metadata,
        mergedFrom: sourceSessionIds,
        mergedAt: new Date().toISOString(),
      }
    });

    // Delete source sessions
    if (updatedSession) {
      await Promise.all(sourceSessionIds.map(id => this.deleteSession(id)));
    }

    return updatedSession;
  }

  /**
   * Duplicate a session
   */
  async duplicateSession(sessionId: string, newName?: string): Promise<SessionData | null> {
    const originalSession = await this.loadSession(sessionId);
    if (!originalSession) return null;

    return await this.createSession({
      name: newName || `${originalSession.name} (copy)`,
      description: `Copied from: ${originalSession.name}`,
      history: originalSession.history,
      modelOverride: originalSession.modelOverride,
      metadata: {
        ...originalSession.metadata,
        copiedFrom: sessionId,
        copiedAt: new Date().toISOString(),
      }
    });
  }
  async autoSave(sessionId: string, history: HistoryItem[], modelOverride?: string): Promise<void> {
    await this.updateSession(sessionId, {
      history,
      modelOverride,
      metadata: { lastAutoSave: new Date().toISOString() },
    });
  }

  private generateSessionId(): string {
    return crypto.randomBytes(16).toString('hex');
  }

  private mapDbRecordToSessionData(record: any): SessionData {
    return {
      id: record.id,
      sessionId: record.sessionId,
      name: record.name,
      description: record.description || undefined,
      createdAt: new Date(record.createdAt),
      updatedAt: new Date(record.updatedAt),
      history: JSON.parse(record.history || '[]').map((item: any) => ({
        ...item,
        id: BigInt(item.id), // Convert string back to BigInt
      })),
      modelOverride: record.modelOverride || undefined,
      metadata: record.metadata ? JSON.parse(record.metadata) : undefined,
    };
  }
}

// Export singleton instance
export const sessionManager = new SessionManager();

// Export for testing
export const _exportedForTest = { SessionManager };