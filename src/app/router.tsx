import { createHashRouter, Navigate } from "react-router-dom";
import { AppOutletContextBridge } from "@/app/AppOutletContextBridge";
import { RouteErrorFallback } from "@/app/RouteErrorFallback";
import { QuickPanelPage } from "@/components/d-screen/quick-panel/QuickPanelPage";
import { AppLayout } from "@/components/d-screen/layout/AppLayout";
import { AccountPage } from "@/pages/AccountPage";
import { AppearancePage } from "@/pages/AppearancePage";
import { AppServerPage } from "@/pages/AppServerPage";
import { ArchivePage } from "@/pages/ArchivePage";
import { BehaviorSettingsPage } from "@/pages/BehaviorSettingsPage";
import { CapabilitiesPage } from "@/pages/CapabilitiesPage";
import { ChatsPage } from "@/pages/ChatsPage";
import { HomePage } from "@/pages/HomePage";
import { HooksPage } from "@/pages/HooksPage";
import { MarketplaceSettingsPage } from "@/pages/MarketplaceSettingsPage";
import { McpServersPage } from "@/pages/McpServersPage";
import { ModelPage } from "@/pages/ModelPage";
import { NewChatRedirect } from "@/pages/NewChatRedirect";
import { PluginDetailPage } from "@/pages/PluginDetailPage";
import { ProjectGitHubPage } from "@/pages/ProjectGitHubPage";
import { ProjectHomePage } from "@/pages/ProjectHomePage";
import { ProjectsPage } from "@/pages/ProjectsPage";
import { ScheduleDetailPage } from "@/pages/ScheduleDetailPage";
import { SchedulesPage } from "@/pages/SchedulesPage";
import { SettingsOverviewPage } from "@/pages/SettingsOverviewPage";
import { SettingsPage } from "@/pages/SettingsPage";
import { ThreadPage } from "@/pages/ThreadPage";
import { VersionPage } from "@/pages/VersionPage";

export const router = createHashRouter([
  {
    path: "/quick-panel",
    element: <QuickPanelPage />,
    errorElement: <RouteErrorFallback fullScreen />,
  },
  {
    path: "/",
    element: <AppLayout />,
    errorElement: <RouteErrorFallback fullScreen />,
    children: [
      {
        element: <AppOutletContextBridge />,
        errorElement: <RouteErrorFallback />,
        children: [
          { index: true, element: <HomePage /> },
          {
            path: "account",
            element: <Navigate replace to="/settings/account" />,
          },
          { path: "chats", element: <ChatsPage /> },
          {
            path: "settings",
            element: <SettingsPage />,
            children: [
              { index: true, element: <SettingsOverviewPage /> },
              { path: "appearance", element: <AppearancePage /> },
              { path: "behavior", element: <BehaviorSettingsPage /> },
              { path: "system-prompt", element: <Navigate replace to="/settings/behavior" /> },
              { path: "goblin", element: <Navigate replace to="/settings/behavior" /> },
              { path: "provider", element: <ModelPage /> },
              { path: "app-server", element: <AppServerPage /> },
              { path: "hooks", element: <HooksPage /> },
              { path: "archive", element: <ArchivePage /> },
              { path: "marketplaces", element: <MarketplaceSettingsPage /> },
              { path: "mcp-servers", element: <McpServersPage /> },
              { path: "account", element: <AccountPage /> },
              { path: "version", element: <VersionPage /> },
            ],
          },
          { path: "schedules", element: <SchedulesPage /> },
          { path: "schedules/:scheduleId", element: <ScheduleDetailPage /> },
          { path: "capabilities/plugins", element: <CapabilitiesPage /> },
          { path: "capabilities/skills", element: <CapabilitiesPage /> },
          {
            path: "capabilities/plugins/:marketplaceName/:pluginName",
            element: <PluginDetailPage />,
          },
          { path: "archive", element: <ArchivePage /> },
          { path: "chat/new", element: <NewChatRedirect /> },
          { path: "chat/:threadId", element: <ThreadPage /> },
          { path: "projects", element: <ProjectsPage /> },
          { path: "projects/:projectId", element: <ProjectHomePage /> },
          { path: "projects/:projectId/github", element: <ProjectGitHubPage /> },
          {
            path: "projects/:projectId/chat/new",
            element: <NewChatRedirect />,
          },
        ],
      },
    ],
  },
]);
