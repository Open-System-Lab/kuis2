import type { Metadata, Viewport } from "next";
import { JetBrains_Mono, Source_Sans_3 } from "next/font/google";
import { connection } from "next/server";
import "katex/dist/katex.min.css";
import "./globals.css";
import { AppShell, SidebarProvider } from "@/components/sidebar";
import { ActivityProvider } from "@/components/activity-dock";
import { ServerEventsProvider } from "@/components/server-events";
import { AppearanceProvider } from "@/components/settings/appearance";
import UpdateBanner from "@/components/update-banner";
import PwaRegister from "@/components/pwa-register";
import { PluginsProvider } from "@/components/plugins";
import { headers } from "next/headers";
import { readThemeBoot, hostIdFromCookieHeader } from "@/src/server";

// Chrome = JetBrains Mono, teaching prose = Source Sans 3, titles = CMU
// Serif (the bundled lh-cmu @font-face in globals.css — no CDN).
const ui = JetBrains_Mono({ subsets: ["latin"], variable: "--font-jetbrains" });
const prose = Source_Sans_3({ subsets: ["latin"], variable: "--font-sans3" });

export const metadata: Metadata = {
	title: "OpenMastery",
	description: "A teacher agent with a memory — sessions, quizzes, and a knowledge graph of what you know.",
	// PWA install bits the app/manifest.ts route can't express. theme-color
	// already rides in viewport below (#141414 dark / #fafafa light).
	applicationName: "OpenMastery",
	appleWebApp: { capable: true, title: "OpenMastery", statusBarStyle: "black-translucent" },
	icons: { apple: "/icons/apple-touch-icon.png", icon: "/icons/icon-512.png" },
	// Next already emits <meta name="mobile-web-app-capable"> from appleWebApp;
	// the legacy apple-* spelling is still what iOS < 17 reads.
	other: { "apple-mobile-web-app-capable": "yes" },
};

export const viewport: Viewport = {
	width: "device-width",
	initialScale: 1,
	viewportFit: "cover",
	interactiveWidget: "resizes-content",
	themeColor: [
		{ media: "(prefers-color-scheme: dark)", color: "#141414" },
		{ media: "(prefers-color-scheme: light)", color: "#fafafa" },
	],
};

export default async function RootLayout({ children }: { children: React.ReactNode }) {
	// The theme is server-rendered — its class AND its color variables —
	// so no first frame ever shows the wrong theme. connection(): the
	// record and the theme files are per-machine disk state — without it a
	// prerendered route (settings) would bake the BUILD machine's record.
	await connection();
	const hostId = hostIdFromCookieHeader((await headers()).get("cookie"));
	const { appearance, theme, vars } = readThemeBoot(hostId);
	return (
		<html
			lang="en"
			className={`${theme.mode} ${ui.variable} ${prose.variable}`}
			style={vars as React.CSSProperties}
			suppressHydrationWarning
		>
			<body className="min-h-dvh antialiased">
			{/* The notification channel rides OUTSIDE everything: sidebar, dock,
				 and pages all subscribe as the polls retire (push S3, 2026-10-02). */}
			<ServerEventsProvider>
				<PluginsProvider>
					<AppearanceProvider initialAppearance={appearance} initialTheme={theme}>
						<SidebarProvider>
							<ActivityProvider>
								<AppShell authed={!!hostId}>{children}</AppShell>
							</ActivityProvider>
						</SidebarProvider>
					</AppearanceProvider>
				</PluginsProvider>
			</ServerEventsProvider>
			{/* Auto-update banner (Wave C): fixed card, Electron-only pushes. */}
			<UpdateBanner />
			{/* Registers /sw.js in browsers only (Electron skips it) — Chrome
			    Android then offers a real "Install app". Renders nothing. */}
			<PwaRegister />
		</body>
		</html>
	);
}
