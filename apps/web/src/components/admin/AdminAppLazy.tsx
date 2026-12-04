"use client";

import dynamic from "next/dynamic";

/**
 * 4.0: the admin's client components, loaded on demand. The public `[...slug]` route serves a custom admin path;
 * importing the admin directly there put its code (hundreds of KB) in the same bundle as every public page.
 */
export const LazyAdminDashboard = dynamic(() => import("./AdminDashboard").then((m) => m.AdminDashboard));
export const LazyAdminLogin = dynamic(() => import("./AdminLogin").then((m) => m.AdminLogin));
export const LazyAdminUIProvider = dynamic(() => import("./ui").then((m) => m.AdminUIProvider));
