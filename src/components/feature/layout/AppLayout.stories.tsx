import type { Story } from "@ruxex/component-catalog";
import { Outlet, Route, Routes } from "react-router-dom";

import { AppLayout } from "./AppLayout";

export default { title: "Feature / Layout / App Layout", contain: true };

export const Default: Story = () => (
  <Routes>
    <Route element={<AppLayout />} path="*">
      <Route element={<Outlet />} path="*" />
    </Route>
  </Routes>
);
