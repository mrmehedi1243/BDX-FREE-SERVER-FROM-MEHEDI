import { useState, useRef, useEffect } from "react";
import { 
  useGetServerLogs, 
  useClearServerLogs, 
  useSendServerCommand,
  getGetServerLogsQueryKey
} from "@workspace/api-client-react";
import { useQueryClient } from "@tanstack/react-query";
import { Terminal, Send, Trash2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { useToast } from "@/hooks/use-toast";

export function ServerConsole({ serverId }: { serverId: number }) {
  const [command, setCommand] = useState("");
  const scrollRef = useRef<HTMLDivElement>(null);
  const queryClient = useQueryClient();
  const { toast } = useToast();

  const { data: logData, isLoading } = useGetServerLogs(serverId, {
    query: {
      refetchInterval: 3000,
      queryKey: getGetServerLogsQueryKey(serverId)
    }
  });

  const sendCommand = useSendServerCommand();
  const clearLogs = useClearServerLogs();

  // Auto-scroll to bottom when logs change
  useEffect(() => {
    if (scrollRef.current) {
      scrollRef.current.scrollTop = scrollRef.current.scrollHeight;
    }
  }, [logData?.logs]);

  const handleCommandSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!command.trim()) return;

    sendCommand.mutate(
      { id: serverId, data: { command } },
      {
        onSuccess: () => {
          setCommand("");
          queryClient.invalidateQueries({ queryKey: getGetServerLogsQueryKey(serverId) });
        },
        onError: (err) => {
          toast({
            variant: "destructive",
            title: "Command Failed",
            description: err.error || "Failed to send command"
          });
        }
      }
    );
  };

  const handleClearLogs = () => {
    clearLogs.mutate(
      { id: serverId },
      {
        onSuccess: () => {
          queryClient.invalidateQueries({ queryKey: getGetServerLogsQueryKey(serverId) });
          toast({ title: "Logs cleared" });
        }
      }
    );
  };

  return (
    <div className="flex flex-col h-[600px] bg-[#0c0c0e]">
      {/* Header bar */}
      <div className="flex items-center justify-between px-4 py-2 border-b border-border/20 bg-black/40">
        <div className="flex items-center gap-2 text-muted-foreground">
          <Terminal className="h-4 w-4" />
          <span className="font-mono text-sm tracking-tight uppercase">Live Console</span>
        </div>
        <Button 
          variant="ghost" 
          size="sm" 
          className="h-8 text-muted-foreground hover:text-foreground font-mono text-xs"
          onClick={handleClearLogs}
          disabled={clearLogs.isPending}
        >
          <Trash2 className="h-3 w-3 mr-2" /> Clear
        </Button>
      </div>

      {/* Log output area */}
      <div 
        ref={scrollRef}
        className="flex-1 overflow-y-auto p-4 font-mono text-sm bg-transparent"
        style={{ scrollBehavior: 'smooth' }}
      >
        {isLoading && !logData ? (
          <div className="text-muted-foreground animate-pulse">CONNECTING_TO_CONSOLE...</div>
        ) : logData?.logs && logData.logs.length > 0 ? (
          <div className="space-y-1">
            {logData.logs.map((log, i) => (
              <div key={i} className="text-green-400 break-words whitespace-pre-wrap">
                {log}
              </div>
            ))}
          </div>
        ) : (
          <div className="text-muted-foreground italic">No logs available.</div>
        )}
      </div>

      {/* Command input */}
      <div className="p-3 bg-black/40 border-t border-border/20">
        <form onSubmit={handleCommandSubmit} className="flex gap-2 relative">
          <div className="absolute left-3 top-1/2 -translate-y-1/2 text-primary font-mono select-none">
            $
          </div>
          <Input
            value={command}
            onChange={(e) => setCommand(e.target.value)}
            placeholder="Type a command..."
            className="pl-8 bg-[#151518] border-border/30 font-mono text-green-100 placeholder:text-muted-foreground/50 rounded-md focus-visible:ring-1 focus-visible:ring-primary/50"
            disabled={sendCommand.isPending}
          />
          <Button 
            type="submit" 
            size="icon" 
            disabled={!command.trim() || sendCommand.isPending}
            className="shrink-0 bg-primary/20 text-primary hover:bg-primary/30 border border-primary/30"
          >
            <Send className="h-4 w-4" />
          </Button>
        </form>
      </div>
    </div>
  );
}
