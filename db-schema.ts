import { sqliteTable, text, integer, index, uniqueIndex } from 'drizzle-orm/sqlite-core';
export const conversations = sqliteTable('conversations', {id:text('id').primaryKey(),owner:text('owner').notNull(),version:integer('version').notNull().default(0),createdAt:text('created_at').notNull(),lastRequest:text('last_request').notNull().default('')});
export const tickets = sqliteTable('tickets', {
 id:text('id').primaryKey(), conversationId:text('conversation_id').notNull(), owner:text('owner').notNull(), subject:text('subject').notNull(),
 handoffState:text('handoff_state').notNull().default('none'), handoffRequestedAt:text('handoff_requested_at'),
 description:text('description').notNull(), area:text('area').notNull(), status:text('status').notNull().default('open'),
 severity:integer('severity').notNull().default(3), severityReason:text('severity_reason').notNull(),
 factors:text('factors').notNull(), diagnosis:text('diagnosis').notNull(), assignee:text('assignee').notNull().default(''),
 createdAt:text('created_at').notNull(), updatedAt:text('updated_at').notNull(), version:integer('version').notNull().default(1),lastUpdate:text('last_update').notNull().default(''),
},t=>[uniqueIndex('tickets_conversation').on(t.conversationId), index('tickets_owner').on(t.owner), index('tickets_queue').on(t.status,t.severity,t.updatedAt)]);
export const messages = sqliteTable('messages', {
 id:text('id').primaryKey(), conversationId:text('conversation_id').notNull(), ticketId:text('ticket_id').references(()=>tickets.id), owner:text('owner').notNull(),
 authorKind:text('author_kind').notNull().default('legacy'),answerRunId:text('answer_run_id'),role:text('role').notNull(), content:text('content').notNull(), internal:integer('internal').notNull().default(0), createdAt:text('created_at').notNull(),
},t=>[index('messages_ticket').on(t.ticketId,t.createdAt),index('messages_conversation_date').on(t.conversationId,t.createdAt)]);
export const events = sqliteTable('events', {
 id:text('id').primaryKey(), ticketId:text('ticket_id').notNull().references(()=>tickets.id),
 kind:text('kind').notNull().default('legacy'),metadata:text('metadata').notNull().default('{}'),actor:text('actor').notNull(), details:text('details').notNull(), createdAt:text('created_at').notNull(),
},t=>[index('events_ticket').on(t.ticketId,t.createdAt),index('events_kind_date').on(t.kind,t.createdAt)]);
export const staff = sqliteTable('staff', { id:text('id').primaryKey(), label:text('label').notNull() });
export const requests = sqliteTable('requests', {
 id:text('id').primaryKey(), owner:text('owner').notNull(), fingerprint:text('fingerprint').notNull(),
 attempt:text('attempt').notNull().default(''),leaseUntil:text('lease_until'),response:text('response'), createdAt:text('created_at').notNull(),
},t=>[index('requests_owner_date').on(t.owner,t.createdAt)]);

// Operations fields are additive; do not edit already-applied migrations.
export const answerRuns = sqliteTable('answer_runs', {
 id:text('id').primaryKey(),conversationId:text('conversation_id').notNull().references(()=>conversations.id),
 messageId:text('message_id'),knowledgeVersion:text('knowledge_version').notNull(),knowledgeHash:text('knowledge_hash').notNull(),
 provenance:text('provenance').notNull(),outcome:text('outcome').notNull(),model:text('model'),triage:text('triage').notNull(),createdAt:text('created_at').notNull(),
},t=>[index('answer_runs_date').on(t.createdAt)]);
export const knowledgeVersions=sqliteTable('knowledge_versions',{
 id:text('id').primaryKey(),state:text('state').notNull(),entries:text('entries').notNull(),sources:text('sources').notNull(),contentHash:text('content_hash').notNull(),
 author:text('author').notNull(),reviewer:text('reviewer'),reason:text('reason').notNull(),revision:integer('revision').notNull().default(1),lastAction:text('last_action').notNull().default(''),createdAt:text('created_at').notNull(),publishedAt:text('published_at'),
});
export const knowledgeControl=sqliteTable('knowledge_control',{id:integer('id').primaryKey(),activeId:text('active_id').notNull().references(()=>knowledgeVersions.id),version:integer('version').notNull().default(1),lastAction:text('last_action').notNull().default('')});
export const knowledgeEvents=sqliteTable('knowledge_events',{id:text('id').primaryKey(),versionId:text('version_id').notNull().references(()=>knowledgeVersions.id),actor:text('actor').notNull(),action:text('action').notNull(),reason:text('reason').notNull(),createdAt:text('created_at').notNull()});
