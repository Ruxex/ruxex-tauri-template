import type { Story } from "@ruxex/component-catalog";
import { McpOAuthLoginActionView } from "./McpOAuthLoginActionView";

export default { title: "Composite / MCP / MCP OAuth Login Action" };

const noAction = async () => undefined;
export const Available: Story = () => (
  <McpOAuthLoginActionView name="catalog-server" canLogin isPending={false} error={null} connectMcpServer={noAction} />
);
export const Starting: Story = () => (
  <McpOAuthLoginActionView name="catalog-server" canLogin isPending error={null} connectMcpServer={noAction} />
);
export const InvalidUrl: Story = () => (
  <McpOAuthLoginActionView
    name="catalog-server"
    canLogin
    isPending={false}
    error={{ key: "oauthAuthorizationUrlIsInvalid" }}
    connectMcpServer={noAction}
  />
);
