import { getTool, listTools } from '../tools/index.js';

export class McpProtocol {
  constructor() {
    this.requestId = 0;
  }

  parseRequest(input) {
    try {
      return JSON.parse(input);
    } catch {
      return null;
    }
  }

  buildResponse(id, result) {
    return JSON.stringify({
      jsonrpc: '2.0',
      id,
      result
    });
  }

  buildError(id, code, message) {
    return JSON.stringify({
      jsonrpc: '2.0',
      id,
      error: { code, message }
    });
  }

  async handleRequest(request) {
    if (!request || request.jsonrpc !== '2.0') {
      return this.buildError(null, -32600, 'Invalid Request');
    }

    const { id, method, params } = request;

    try {
      switch (method) {
        case 'initialize':
          return this.buildResponse(id, {
            protocolVersion: '2024-11-05',
            capabilities: { tools: {} },
            serverInfo: { name: 'hwc-growth-mcp', version: '1.0.0' }
          });

        case 'tools/list':
          return this.buildResponse(id, { tools: listTools() });

        case 'tools/call':
          return await this.handleToolCall(id, params);

        default:
          return this.buildError(id, -32601, `Method not found: ${method}`);
      }
    } catch (error) {
      console.error('[McpProtocol] Error handling request:', error);
      return this.buildError(id, -32603, `Internal error: ${error.message}`);
    }
  }

  async handleToolCall(id, params) {
    const { name, arguments: args = {} } = params;
    const tool = getTool(name);

    if (!tool) {
      return this.buildError(id, -32602, `Tool not found: ${name}`);
    }

    try {
      const result = await tool.execute(args);
      return this.buildResponse(id, { content: [{ type: 'text', text: JSON.stringify(result) }] });
    } catch (error) {
      return this.buildError(id, -32603, `Tool execution failed: ${error.message}`);
    }
  }
}
