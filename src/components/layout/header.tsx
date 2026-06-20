import { useState } from "react";
import { Link, useLocation } from "wouter";
import { useLogout } from "@workspace/api-client-react";
import { Button } from "@/components/ui/button";
import { LogOut, LayoutDashboard, ShieldAlert, Terminal } from "lucide-react";
import { useQueryClient } from "@tanstack/react-query";

export function Header({ user }: { user: any }) {
  const [, setLocation] = useLocation();
  const logout = useLogout();
  const queryClient = useQueryClient();

  const handleLogout = () => {
    logout.mutate(undefined, {
      onSuccess: () => {
        queryClient.clear();
        setLocation("/login");
      },
    });
  };

  return (
    <header className="border-b border-border bg-card">
      <div className="container mx-auto px-4 h-16 flex items-center justify-between">
        <div className="flex items-center gap-6">
          <Link href="/dashboard" className="flex items-center gap-2 text-primary hover:text-primary/80 transition-colors">
            <Terminal className="h-6 w-6" />
            <span className="font-bold tracking-tight text-lg">BDX HOSTING</span>
          </Link>

          <nav className="flex items-center gap-1 ml-4">
            <Link href="/dashboard" className="px-3 py-2 text-sm font-medium text-muted-foreground hover:text-foreground rounded-md hover:bg-accent transition-colors flex items-center gap-2">
              <LayoutDashboard className="h-4 w-4" />
              Dashboard
            </Link>
            {user?.isAdmin && (
              <Link href="/admin" className="px-3 py-2 text-sm font-medium text-muted-foreground hover:text-foreground rounded-md hover:bg-accent transition-colors flex items-center gap-2">
                <ShieldAlert className="h-4 w-4" />
                Admin
              </Link>
            )}
          </nav>
        </div>

        <div className="flex items-center gap-4">
          <div className="text-sm text-muted-foreground font-mono">
            Welcome: <span className="text-foreground">{user?.username}</span>
          </div>
          <Button variant="outline" size="sm" onClick={handleLogout} className="gap-2" disabled={logout.isPending}>
            <LogOut className="h-4 w-4" />
            Logout
          </Button>
        </div>
      </div>
    </header>
  );
}
