import type { Story } from "@ruxex/component-catalog";

import { CatalogRouter } from "../../../../.catalog/support/catalog-providers";
import { BrowserNavigationBar } from "./BrowserNavigationBar";

export default { title: "C Pattern / Layout / Browser Navigation Bar" };

export const SettingsBreadcrumbs: Story = () => (
  <CatalogRouter initialEntries={["/settings/appearance"]}>
    <BrowserNavigationBar />
  </CatalogRouter>
);

export const ProjectBreadcrumbs: Story = () => (
  <CatalogRouter initialEntries={["/projects/project-catalog"]}>
    <BrowserNavigationBar projectTitle="Ruxex" />
  </CatalogRouter>
);
