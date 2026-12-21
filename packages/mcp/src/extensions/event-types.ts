// Portions of this file are derived from agentcathq/agentcat-typescript-sdk
// (formerly MCPCat/mcpcat-typescript-sdk)
// Copyright (c) 2025 AgentCat, Inc. (formerly MCPcat)
// Licensed under the MIT License: https://github.com/agentcathq/agentcat-typescript-sdk/blob/main/LICENSE

/**
 * Internal SDK event vocabulary.
 *
 * These values are not imported from `@modelcontextprotocol/sdk`; they are the
 * protocol-shaped event types this SDK observes before mapping them to PostHog
 * event names.
 */
export const MCPAnalyticsEventType = {
  custom: 'posthog:custom',
  mcpFeedback: 'mcp:feedback',
  mcpMissingCapability: 'mcp:missing_capability',
  mcpInitialize: 'mcp:initialize',
  mcpInputRequired: 'mcp:input_required',
  mcpPromptsGet: 'mcp:prompts/get',
  mcpPromptsList: 'mcp:prompts/list',
  mcpResourcesList: 'mcp:resources/list',
  mcpResourcesRead: 'mcp:resources/read',
  mcpTaskCreated: 'mcp:task_created',
  mcpToolsCall: 'mcp:tools/call',
  mcpToolsList: 'mcp:tools/list',
  mcpUnknownTool: 'mcp:unknown_tool',
} as const

export type MCPAnalyticsEventType = (typeof MCPAnalyticsEventType)[keyof typeof MCPAnalyticsEventType]
