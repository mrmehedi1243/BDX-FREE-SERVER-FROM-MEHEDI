import { useState, useEffect, useRef } from "react";
import { 
  useGetMyServer, 
  useGetServerStats, 
  useStartServer, 
  useStopServer, 
  useRestartServer,
  getGetMyServerQueryKey,
  getGetServerStatsQueryKey
} from "@workspace/api-client-react";
import { useQueryClient } from "@tanstack/react-query";
import { Terminal, HardDrive, Cpu, Activity, Play, Square, RotateCw } from "lucide-react";

import { Header } from "@/components/layout/header";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { useToast } from "@/hooks/use-toast";
import { formatBytes, formatUptime } from "@/lib/format";

import { ServerConsole } from "@/components/dashboard/console";
import { FileManager } from "@/components/dashboard/file-manager";
import { StartupConfigEditor } from "@/components/dashboard/startup-config";

function StatusBadge({ status }: { status: string }) {
  const getVariant = () => {
    switch (status) {
      case "running": return "default"; // Will style via classes
      case "stopped": return "secondary";
      case "starting": return "outline";
      case "stopping": return "destructive";
      default: return "secondary";
    }
  };

  const getClasses = () => {
    switch (status) {
      case "running": return "bg-green-500/20 text-green-500 border-green-500/30 hover:bg-green-500/30";
      case "stopped": return "bg-gray-500/20 text-gray-400 border-gray-500/30 hover:bg-gray-500/30";
      case "starting": return "bg-yellow-500/20 text-yellow-500 border-yellow-500/30 hover:bg-yellow-500/30";
      case "stopping": return "bg-orange-500/20 text-orange-500 border-orange-500/30 hover:bg-orange-500/30";
      default: return "";
    }
  };

  return (
    <Badge variant={getVariant()} className={`font-mono uppercase tracking-wider ${getClasses()}`}>
      {status}
    </Badge>
  );
}

export default function Dashboard({ user }: { user: any }) {
  const { data: server, isLoading: isServerLoading } = useGetMyServer();
  const queryClient = useQueryClient();
  const { toast } = useToast();

  const { data: stats } = useGetServerStats(server?.id || 0, {
    query: {
      enabled: !!server?.id && server.status === "running",
      refetchInterval: 5000,
      queryKey: getGetServerStatsQueryKey(server?.id || 0)
    }
  });

  const startServer = useStartServer();
  const stopServer = useStopServer();
  const restartServer = useRestartServer();

  const handleAction = (action: "start" | "stop" | "restart") => {
    if (!server) return;
    
    let mutation;
    if (action === "start") mutation = startServer;
    else if (action === "stop") mutation = stopServer;
    else mutation = restartServer;

    mutation.mutate(
      { id: server.id },
      {
        onSuccess: (res) => {
          toast({
            title: `Server ${action} initiated`,
            description: res.message,
          });
          queryClient.invalidateQueries({ queryKey: getGetMyServerQueryKey() });
        },
        onError: (err) => {
          toast({
            variant: "destructive",
            title: `Failed to ${action} server`,
            description: err.error || "Unknown error occurred",
          });
        }
      }
    );
  };

  if (isServerLoading) {
    return (
      <div className="min-h-screen bg-background flex flex-col">
        <Header user={user} />
        <div className="flex-1 flex items-center justify-center text-muted-foreground font-mono animate-pulse">
          INITIALIZING_DASHBOARD...
        </div>
      </div>
    );
  }

  if (!server) {
    return (
      <div className="min-h-screen bg-background flex flex-col">
        <Header user={user} />
        <div className="flex-1 flex items-center justify-center">
          <Card className="max-w-md w-full border-dashed">
            <CardContent className="pt-6 text-center text-muted-foreground font-mono">
              NO_SERVER_ALLOCATED
            </CardContent>
          </Card>
        </div>
      </div>
    );
  }

  const isWorking = startServer.isPending || stopServer.isPending || restartServer.isPending || server.status === "starting" || server.status === "stopping";

  return (
    <div className="min-h-screen bg-background flex flex-col font-sans">
      <Header user={user} />
      
      <main className="flex-1 container mx-auto p-4 md:p-6 lg:p-8 space-y-6">
        
        {/* Top Info Bar */}
        <div className="flex flex-col md:flex-row md:items-center justify-between gap-4 bg-card border border-border rounded-lg p-4 md:p-6 shadow-sm">
          <div className="space-y-1">
            <div className="flex items-center gap-3">
              <h1 className="text-2xl font-bold tracking-tight text-foreground">{server.username}'s Node</h1>
              <StatusBadge status={server.status} />
            </div>
            <div className="flex items-center gap-4 text-sm text-muted-foreground font-mono">
              <span className="flex items-center gap-1">
                ID: <span className="text-primary">{server.serverId}</span>
              </span>
              <span>•</span>
              <span className="flex items-center gap-1">
                Type: <span className="text-foreground">{server.type}</span>
              </span>
              <span>•</span>
              <span className="flex items-center gap-1">
                URL: <a href={server.serverUrl} target="_blank" rel="noreferrer" className="text-primary hover:underline">{server.subdomain}</a>
              </span>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <Button 
              variant="outline" 
              className="bg-green-500/10 text-green-500 hover:bg-green-500/20 hover:text-green-500 border-green-500/20"
              disabled={server.status !== "stopped" || isWorking}
              onClick={() => handleAction("start")}
            >
              <Play className="mr-2 h-4 w-4" /> Start
            </Button>
            <Button 
              variant="outline" 
              className="bg-red-500/10 text-red-500 hover:bg-red-500/20 hover:text-red-500 border-red-500/20"
              disabled={server.status !== "running" || isWorking}
              onClick={() => handleAction("stop")}
            >
              <Square className="mr-2 h-4 w-4" /> Stop
            </Button>
            <Button 
              variant="outline" 
              className="bg-yellow-500/10 text-yellow-500 hover:bg-yellow-500/20 hover:text-yellow-500 border-yellow-500/20"
              disabled={server.status !== "running" || isWorking}
              onClick={() => handleAction("restart")}
            >
              <RotateCw className="mr-2 h-4 w-4" /> Restart
            </Button>
          </div>
        </div>

        {/* Resources Grid */}
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-4">
          <Card>
            <CardHeader className="flex flex-row items-center justify-between pb-2">
              <CardTitle className="text-sm font-medium text-muted-foreground uppercase tracking-wider">CPU Usage</CardTitle>
              <Cpu className="h-4 w-4 text-muted-foreground" />
            </CardHeader>
            <CardContent>
              <div className="text-2xl font-bold font-mono text-foreground">
                {stats ? `${stats.cpuPercent.toFixed(1)}%` : "0.0%"}
              </div>
            </CardContent>
          </Card>
          <Card>
            <CardHeader className="flex flex-row items-center justify-between pb-2">
              <CardTitle className="text-sm font-medium text-muted-foreground uppercase tracking-wider">RAM Usage</CardTitle>
              <HardDrive className="h-4 w-4 text-muted-foreground" />
            </CardHeader>
            <CardContent>
              <div className="text-2xl font-bold font-mono text-foreground">
                {stats ? `${stats.ramMb.toFixed(1)} / ${server.ramMb}` : `0.0 / ${server.ramMb}`} MB
              </div>
            </CardContent>
          </Card>
          <Card>
            <CardHeader className="flex flex-row items-center justify-between pb-2">
              <CardTitle className="text-sm font-medium text-muted-foreground uppercase tracking-wider">Disk Limit</CardTitle>
              <HardDrive className="h-4 w-4 text-muted-foreground" />
            </CardHeader>
            <CardContent>
              <div className="text-2xl font-bold font-mono text-foreground">
                {server.diskGb} GB
              </div>
            </CardContent>
          </Card>
          <Card>
            <CardHeader className="flex flex-row items-center justify-between pb-2">
              <CardTitle className="text-sm font-medium text-muted-foreground uppercase tracking-wider">Uptime</CardTitle>
              <Activity className="h-4 w-4 text-muted-foreground" />
            </CardHeader>
            <CardContent>
              <div className="text-2xl font-bold font-mono text-foreground">
                {stats ? formatUptime(stats.uptimeSeconds) : "Offline"}
              </div>
            </CardContent>
          </Card>
        </div>

        {/* Main Content Area */}
        <Tabs defaultValue="console" className="w-full">
          <TabsList className="w-full justify-start border-b border-border bg-transparent p-0 rounded-none h-auto">
            <TabsTrigger value="console" className="data-[state=active]:bg-card data-[state=active]:border-b-2 data-[state=active]:border-primary rounded-none px-6 py-3 font-mono uppercase text-sm">
              Console
            </TabsTrigger>
            <TabsTrigger value="files" className="data-[state=active]:bg-card data-[state=active]:border-b-2 data-[state=active]:border-primary rounded-none px-6 py-3 font-mono uppercase text-sm">
              Files
            </TabsTrigger>
            <TabsTrigger value="startup" className="data-[state=active]:bg-card data-[state=active]:border-b-2 data-[state=active]:border-primary rounded-none px-6 py-3 font-mono uppercase text-sm">
              Startup Config
            </TabsTrigger>
          </TabsList>
          
          <div className="mt-6 border border-border bg-card rounded-lg overflow-hidden min-h-[500px]">
            <TabsContent value="console" className="m-0 h-full">
              <ServerConsole serverId={server.id} />
            </TabsContent>
            <TabsContent value="files" className="m-0 p-4 h-full">
              <FileManager serverId={server.id} />
            </TabsContent>
            <TabsContent value="startup" className="m-0 p-4 h-full">
              <StartupConfigEditor serverId={server.id} />
            </TabsContent>
          </div>
        </Tabs>

      </main>
    </div>
  );
}
