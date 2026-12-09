"use client";

import { AuthProvider } from "@/lib/auth";
import { AppShell } from "@/components/shell";
import { ConfirmProvider } from "@/components/ui";
import { WhatsAppProvider } from "@/components/whatsapp";

export default function AppLayout({ children }: { children: React.ReactNode }) {
  return (
    <AuthProvider>
      <ConfirmProvider>
        <WhatsAppProvider><AppShell>{children}</AppShell></WhatsAppProvider>
      </ConfirmProvider>
    </AuthProvider>
  );
}
