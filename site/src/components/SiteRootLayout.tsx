import { MotionConfig } from "framer-motion";
import { Outlet, ScrollRestoration } from "react-router-dom";

import { SiteThemeProvider } from "../hooks/useSiteTheme";

export function SiteRootLayout() {
  return (
    <SiteThemeProvider>
      <MotionConfig reducedMotion="user">
        <Outlet />
        <ScrollRestoration />
      </MotionConfig>
    </SiteThemeProvider>
  );
}
