import { useState } from "react";
import { useForm } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import * as z from "zod";
import { 
  useGetAdminStats, 
  useListUsers, 
  useCreateUser, 
  useDeleteUser,
  getGetAdminStatsQueryKey,
  getListUsersQueryKey
} from "@workspace/api-client-react";
import { useQueryClient } from "@tanstack/react-query";
import { Users, Server as ServerIcon, ShieldAlert, Plus, Trash2, Copy, Check } from "lucide-react";

import { Header } from "@/components/layout/header";
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  Table,
  Body,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
  DialogFooter,
} from "@/components/ui/dialog";
import {
  Form,
  FormControl,
  FormDescription,
  FormField,
  FormItem,
  FormLabel,
  FormMessage,
} from "@/components/ui/form";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { useToast } from "@/hooks/use-toast";
import { Badge } from "@/components/ui/badge";

const createUserSchema = z.object({
  username: z.string().min(3, "Username must be at least 3 characters").regex(/^[a-z0-9_]+$/, "Only lowercase letters, numbers, and underscores allowed"),
  password: z.string().min(6, "Password must be at least 6 characters"),
  serverType: z.enum(["node", "python"]),
  ramMb: z.coerce.number().min(128).max(8192),
  diskGb: z.coerce.number().min(1).max(100),
});

export default function Admin({ user }: { user: any }) {
  const [isCreateOpen, setIsCreateOpen] = useState(false);
  const [copiedUrl, setCopiedUrl] = useState<string | null>(null);
  const queryClient = useQueryClient();
  const { toast } = useToast();

  const { data: stats } = useGetAdminStats({
    query: {
      queryKey: getGetAdminStatsQueryKey()
    }
  });

  const { data: users, isLoading: usersLoading } = useListUsers({
    query: {
      queryKey: getListUsersQueryKey()
    }
  });

  const createUser = useCreateUser();
  const deleteUser = useDeleteUser();

  const form = useForm<z.infer<typeof createUserSchema>>({
    resolver: zodResolver(createUserSchema),
    defaultValues: {
      username: "",
      password: "",
      serverType: "node",
      ramMb: 512,
      diskGb: 5,
    },
  });

  const onSubmit = (values: z.infer<typeof createUserSchema>) => {
    createUser.mutate(
      { data: values },
      {
        onSuccess: (res) => {
          toast({
            title: "User Created",
            description: `Successfully provisioned server at ${res.subdomain}`,
          });
          setIsCreateOpen(false);
          form.reset();
          queryClient.invalidateQueries({ queryKey: getGetAdminStatsQueryKey() });
          queryClient.invalidateQueries({ queryKey: getListUsersQueryKey() });
        },
        onError: (err) => {
          toast({
            variant: "destructive",
            title: "Creation Failed",
            description: err.error || "Failed to create user",
          });
        }
      }
    );
  };

  const handleDelete = (id: number) => {
    if (!confirm("Are you sure you want to delete this user and their server? This action is irreversible.")) return;

    deleteUser.mutate(
      { id },
      {
        onSuccess: () => {
          toast({ title: "User Deleted", description: "User and associated resources removed." });
          queryClient.invalidateQueries({ queryKey: getGetAdminStatsQueryKey() });
          queryClient.invalidateQueries({ queryKey: getListUsersQueryKey() });
        },
        onError: (err) => {
          toast({
            variant: "destructive",
            title: "Deletion Failed",
            description: err.error || "Could not delete user",
          });
        }
      }
    );
  };

  const copyToClipboard = (text: string) => {
    navigator.clipboard.writeText(text);
    setCopiedUrl(text);
    setTimeout(() => setCopiedUrl(null), 2000);
  };

  return (
    <div className="min-h-screen bg-background flex flex-col font-sans">
      <Header user={user} />
      
      <main className="flex-1 container mx-auto p-4 md:p-6 lg:p-8 space-y-8">
        <div className="flex items-center justify-between">
          <div>
            <h1 className="text-3xl font-bold tracking-tight text-foreground flex items-center gap-3">
              <ShieldAlert className="h-8 w-8 text-primary" />
              Administration
            </h1>
            <p className="text-muted-foreground mt-1">System overview and user management</p>
          </div>
          
          <Dialog open={isCreateOpen} onOpenChange={setIsCreateOpen}>
            <DialogTrigger asChild>
              <Button className="gap-2">
                <Plus className="h-4 w-4" /> Provision User
              </Button>
            </DialogTrigger>
            <DialogContent className="sm:max-w-[500px]">
              <DialogHeader>
                <DialogTitle>Provision New User</DialogTitle>
                <DialogDescription>
                  Create a new user account and allocate server resources.
                </DialogDescription>
              </DialogHeader>
              
              <Form {...form}>
                <form onSubmit={form.handleSubmit(onSubmit)} className="space-y-4 py-4">
                  <div className="grid grid-cols-2 gap-4">
                    <FormField
                      control={form.control}
                      name="username"
                      render={({ field }) => (
                        <FormItem>
                          <FormLabel>Username</FormLabel>
                          <FormControl>
                            <Input placeholder="johndoe" {...field} />
                          </FormControl>
                          <FormMessage />
                        </FormItem>
                      )}
                    />
                    <FormField
                      control={form.control}
                      name="password"
                      render={({ field }) => (
                        <FormItem>
                          <FormLabel>Password</FormLabel>
                          <FormControl>
                            <Input type="password" placeholder="••••••••" {...field} />
                          </FormControl>
                          <FormMessage />
                        </FormItem>
                      )}
                    />
                  </div>
                  
                  <FormField
                    control={form.control}
                    name="serverType"
                    render={({ field }) => (
                      <FormItem>
                        <FormLabel>Environment Type</FormLabel>
                        <Select onValueChange={field.onChange} defaultValue={field.value}>
                          <FormControl>
                            <SelectTrigger>
                              <SelectValue placeholder="Select an environment" />
                            </SelectTrigger>
                          </FormControl>
                          <SelectContent>
                            <SelectItem value="node">Node.js</SelectItem>
                            <SelectItem value="python">Python</SelectItem>
                          </SelectContent>
                        </Select>
                        <FormMessage />
                      </FormItem>
                    )}
                  />

                  <div className="grid grid-cols-2 gap-4">
                    <FormField
                      control={form.control}
                      name="ramMb"
                      render={({ field }) => (
                        <FormItem>
                          <FormLabel>RAM Limit (MB)</FormLabel>
                          <FormControl>
                            <Input type="number" {...field} />
                          </FormControl>
                          <FormMessage />
                        </FormItem>
                      )}
                    />
                    <FormField
                      control={form.control}
                      name="diskGb"
                      render={({ field }) => (
                        <FormItem>
                          <FormLabel>Disk Limit (GB)</FormLabel>
                          <FormControl>
                            <Input type="number" {...field} />
                          </FormControl>
                          <FormMessage />
                        </FormItem>
                      )}
                    />
                  </div>
                  
                  <DialogFooter className="pt-4">
                    <Button type="button" variant="outline" onClick={() => setIsCreateOpen(false)}>Cancel</Button>
                    <Button type="submit" disabled={createUser.isPending}>
                      {createUser.isPending ? "Provisioning..." : "Create User"}
                    </Button>
                  </DialogFooter>
                </form>
              </Form>
            </DialogContent>
          </Dialog>
        </div>

        {/* Stats Overview */}
        <div className="grid grid-cols-1 md:grid-cols-4 gap-4">
          <Card className="bg-card/50">
            <CardHeader className="flex flex-row items-center justify-between pb-2">
              <CardTitle className="text-sm font-medium text-muted-foreground">Total Users</CardTitle>
              <Users className="h-4 w-4 text-muted-foreground" />
            </CardHeader>
            <CardContent>
              <div className="text-3xl font-bold font-mono text-foreground">
                {stats?.totalUsers || 0}
              </div>
            </CardContent>
          </Card>
          <Card className="bg-card/50">
            <CardHeader className="flex flex-row items-center justify-between pb-2">
              <CardTitle className="text-sm font-medium text-muted-foreground">Total Servers</CardTitle>
              <ServerIcon className="h-4 w-4 text-muted-foreground" />
            </CardHeader>
            <CardContent>
              <div className="text-3xl font-bold font-mono text-foreground">
                {stats?.totalServers || 0}
              </div>
            </CardContent>
          </Card>
          <Card className="bg-card/50 border-green-500/20">
            <CardHeader className="flex flex-row items-center justify-between pb-2">
              <CardTitle className="text-sm font-medium text-green-500/80">Active Nodes</CardTitle>
              <ServerIcon className="h-4 w-4 text-green-500/50" />
            </CardHeader>
            <CardContent>
              <div className="text-3xl font-bold font-mono text-green-500">
                {stats?.runningServers || 0}
              </div>
            </CardContent>
          </Card>
          <Card className="bg-card/50 border-gray-500/20">
            <CardHeader className="flex flex-row items-center justify-between pb-2">
              <CardTitle className="text-sm font-medium text-gray-400">Stopped Nodes</CardTitle>
              <ServerIcon className="h-4 w-4 text-gray-500/50" />
            </CardHeader>
            <CardContent>
              <div className="text-3xl font-bold font-mono text-gray-400">
                {stats?.stoppedServers || 0}
              </div>
            </CardContent>
          </Card>
        </div>

        {/* User List Table */}
        <Card className="border-border">
          <CardHeader>
            <CardTitle>Provisioned Users</CardTitle>
            <CardDescription>Manage user access and server allocation</CardDescription>
          </CardHeader>
          <CardContent>
            {usersLoading ? (
              <div className="space-y-2 py-4">
                <div className="h-10 bg-muted/20 animate-pulse rounded" />
                <div className="h-10 bg-muted/20 animate-pulse rounded" />
                <div className="h-10 bg-muted/20 animate-pulse rounded" />
              </div>
            ) : !users || users.length === 0 ? (
              <div className="text-center py-10 text-muted-foreground font-mono">
                NO_USERS_FOUND
              </div>
            ) : (
              <div className="rounded-md border border-border">
                <Table>
                  <TableHeader className="bg-muted/30">
                    <TableRow>
                      <TableHead>ID</TableHead>
                      <TableHead>Username</TableHead>
                      <TableHead>Role</TableHead>
                      <TableHead>Server Subdomain</TableHead>
                      <TableHead>Created</TableHead>
                      <TableHead className="text-right">Actions</TableHead>
                    </TableRow>
                  </TableHeader>
                  <tbody className="divide-y divide-border">
                    {users.map((u) => (
                      <TableRow key={u.id}>
                        <TableCell className="font-mono text-muted-foreground">#{u.id}</TableCell>
                        <TableCell className="font-medium">{u.username}</TableCell>
                        <TableCell>
                          {u.isAdmin ? (
                            <Badge variant="default" className="bg-primary/20 text-primary border-primary/30">ADMIN</Badge>
                          ) : (
                            <Badge variant="secondary" className="font-mono">USER</Badge>
                          )}
                        </TableCell>
                        <TableCell>
                          {u.subdomain ? (
                            <div className="flex items-center gap-2">
                              <span className="font-mono text-sm text-muted-foreground truncate max-w-[200px] inline-block" title={u.subdomain}>
                                {u.subdomain}
                              </span>
                              <Button 
                                variant="ghost" 
                                size="icon" 
                                className="h-6 w-6 text-muted-foreground hover:text-foreground"
                                onClick={() => copyToClipboard(u.subdomain)}
                              >
                                {copiedUrl === u.subdomain ? <Check className="h-3 w-3 text-green-500" /> : <Copy className="h-3 w-3" />}
                              </Button>
                            </div>
                          ) : (
                            <span className="text-muted-foreground italic text-sm">None</span>
                          )}
                        </TableCell>
                        <TableCell className="text-muted-foreground text-sm font-mono">
                          {new Date(u.createdAt).toLocaleDateString()}
                        </TableCell>
                        <TableCell className="text-right">
                          <Button 
                            variant="ghost" 
                            size="icon" 
                            className="text-destructive hover:bg-destructive/10 hover:text-destructive h-8 w-8"
                            onClick={() => handleDelete(u.id)}
                            disabled={deleteUser.isPending || u.isAdmin}
                            title={u.isAdmin ? "Cannot delete admin" : "Delete user"}
                          >
                            <Trash2 className="h-4 w-4" />
                          </Button>
                        </TableCell>
                      </TableRow>
                    ))}
                  </tbody>
                </Table>
              </div>
            )}
          </CardContent>
        </Card>
      </main>
    </div>
  );
}
