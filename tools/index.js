import { signTool } from './sign.js';
import { tasksTool } from './tasks.js';
import { pointsTool } from './points.js';
import { pointsDetailTool } from './points-detail.js';
import { signStatusTool } from './sign-status.js';
import { exchangeTool } from './exchange.js';

export const tools = [
  signTool,
  signStatusTool,
  tasksTool,
  pointsTool,
  pointsDetailTool,
  exchangeTool
];

export const toolMap = new Map(tools.map(tool => [tool.name, tool]));

export function getTool(name) {
  return toolMap.get(name);
}

export function listTools() {
  return tools.map(({ name, description, inputSchema }) => ({
    name,
    description,
    inputSchema
  }));
}
