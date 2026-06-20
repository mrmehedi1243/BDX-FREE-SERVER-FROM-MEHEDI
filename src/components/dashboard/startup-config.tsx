import { useEffect } from "react";
import { useForm } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import * as z from "zod";
import { 
  useGetServerStartup, 
  useUpdateServerStartup,
  getGetServerStartupQueryKey
} from "@workspace/api-client-react";
import { useQueryClient } from "@tanstack/react-query";
import { Save, AlertCircle, Settings } from "lucide-react";

import { Button } from "@/components/ui/button";
import {
  Form,
  FormControl,
  FormDescription,
  FormField,
  FormItem,
  FormLabel,
  FormMessage,
} from "@/components/ui/form";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { useToast } from "@/hooks/use-toast";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Skeleton } from "@/components/ui/skeleton";

const startupSchema = z.object({
  startCommand: z.string().min(1, "Start command cannot be empty"),
  envVars: z.string()
});

export function StartupConfigEditor({ serverId }: { serverId: number }) {
  const { toast } = useToast();
  const queryClient = useQueryClient();

  const { data: config, isLoading } = useGetServerStartup(serverId, {
    query: {
      queryKey: getGetServerStartupQueryKey(serverId)
    }
  });

  const updateConfig = useUpdateServerStartup();

  const form = useForm<z.infer<typeof startupSchema>>({
    resolver: zodResolver(startupSchema),
    defaultValues: {
      startCommand: "",
      envVars: "",
    },
  });

  useEffect(() => {
    if (config) {
      // Convert env object to string format for textarea (KEY=VALUE)
      const envString = config.environment 
        ? Object.entries(config.environment).map(([k, v]) => `${k}=${v}`).join('\n')
        : "";
      
      form.reset({
        startCommand: config.startCommand,
        envVars: envString
      });
    }
  }, [config, form]);

  const onSubmit = (values: z.infer<typeof startupSchema>) => {
    // Parse env string back to object
    const envObj: Record<string, string> = {};
    if (values.envVars.trim()) {
      const lines = values.envVars.split('\n');
      for (const line of lines) {
        if (!line.trim() || line.startsWith('#')) continue;
        const [key, ...valueParts] = line.split('=');
        if (key && valueParts.length > 0) {
          envObj[key.trim()] = valueParts.join('=').trim();
        }
      }
    }

    updateConfig.mutate(
      { 
        id: serverId, 
        data: { 
          startCommand: values.startCommand,
          environment: envObj 
        } 
      },
      {
        onSuccess: () => {
          toast({
            title: "Configuration Saved",
            description: "Startup settings have been updated successfully.",
          });
          queryClient.invalidateQueries({ queryKey: getGetServerStartupQueryKey(serverId) });
        },
        onError: (err) => {
          toast({
            variant: "destructive",
            title: "Save Failed",
            description: err.error || "Could not update configuration",
          });
        }
      }
    );
  };

  if (isLoading) {
    return (
      <div className="space-y-6">
        <Skeleton className="h-24 w-full" />
        <Skeleton className="h-48 w-full" />
      </div>
    );
  }

  return (
    <div className="max-w-3xl space-y-6">
      <Alert className="bg-primary/5 border-primary/20 text-primary">
        <AlertCircle className="h-4 w-4" />
        <AlertTitle>Startup Configuration</AlertTitle>
        <AlertDescription>
          These settings dictate how your server process is launched. Changes take effect on the next server restart.
        </AlertDescription>
      </Alert>

      <Form {...form}>
        <form onSubmit={form.handleSubmit(onSubmit)} className="space-y-8">
          <FormField
            control={form.control}
            name="startCommand"
            render={({ field }) => (
              <FormItem>
                <div className="flex items-center gap-2 mb-2">
                  <Settings className="h-4 w-4 text-muted-foreground" />
                  <FormLabel className="text-base">Startup Command</FormLabel>
                </div>
                <FormDescription>
                  The executable command that runs your application.
                </FormDescription>
                <FormControl>
                  <Input 
                    placeholder="node index.js" 
                    className="font-mono bg-black/40 border-border" 
                    {...field} 
                  />
                </FormControl>
                <FormMessage />
              </FormItem>
            )}
          />

          <FormField
            control={form.control}
            name="envVars"
            render={({ field }) => (
              <FormItem>
                <FormLabel className="text-base">Environment Variables</FormLabel>
                <FormDescription>
                  Define environment variables line by line in <code className="text-primary bg-primary/10 px-1 rounded">KEY=VALUE</code> format.
                </FormDescription>
                <FormControl>
                  <Textarea 
                    placeholder="PORT=8080&#10;NODE_ENV=production&#10;DATABASE_URL=postgres://..." 
                    className="font-mono min-h-[200px] bg-black/40 border-border resize-y" 
                    {...field} 
                  />
                </FormControl>
                <FormMessage />
              </FormItem>
            )}
          />

          <Button type="submit" disabled={updateConfig.isPending} className="gap-2">
            <Save className="h-4 w-4" />
            {updateConfig.isPending ? "Saving..." : "Save Configuration"}
          </Button>
        </form>
      </Form>
    </div>
  );
}
