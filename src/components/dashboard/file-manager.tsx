import { useListServerFiles, getListServerFilesQueryKey } from "@workspace/api-client-react";
import { FileText, Folder, HardDrive, Clock, ArrowRight } from "lucide-react";
import { formatBytes } from "@/lib/format";
import {
  Table,
  Body,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { Skeleton } from "@/components/ui/skeleton";
import { ScrollArea } from "@/components/ui/scroll-area";

export function FileManager({ serverId }: { serverId: number }) {
  const { data: files, isLoading, isError } = useListServerFiles(serverId, {
    query: {
      queryKey: getListServerFilesQueryKey(serverId)
    }
  });

  if (isLoading) {
    return (
      <div className="space-y-4 p-4">
        <Skeleton className="h-10 w-full" />
        <Skeleton className="h-10 w-full" />
        <Skeleton className="h-10 w-full" />
        <Skeleton className="h-10 w-full" />
      </div>
    );
  }

  if (isError) {
    return (
      <div className="p-8 text-center text-destructive font-mono border border-destructive/20 rounded-md bg-destructive/5">
        ERROR: FAILED_TO_FETCH_DIRECTORY_CONTENTS
      </div>
    );
  }

  if (!files || files.length === 0) {
    return (
      <div className="p-12 text-center text-muted-foreground font-mono flex flex-col items-center justify-center">
        <HardDrive className="h-12 w-12 mb-4 opacity-20" />
        <div>DIRECTORY_IS_EMPTY</div>
      </div>
    );
  }

  return (
    <div className="flex flex-col h-[550px]">
      <div className="flex items-center gap-2 mb-4 font-mono text-sm text-muted-foreground px-2">
        <Folder className="h-4 w-4 text-primary" />
        <span className="text-foreground">/home/container</span>
      </div>
      
      <ScrollArea className="flex-1 rounded-md border border-border">
        <Table>
          <TableHeader className="bg-muted/50 sticky top-0 backdrop-blur z-10">
            <TableRow>
              <TableHead className="w-[400px]">Name</TableHead>
              <TableHead>Size</TableHead>
              <TableHead>Last Modified</TableHead>
              <TableHead className="text-right">Action</TableHead>
            </TableRow>
          </TableHeader>
          <tbody className="divide-y divide-border">
            {files.map((file) => (
              <TableRow key={file.name} className="hover:bg-muted/30 group">
                <TableCell className="font-medium font-mono flex items-center gap-3">
                  {file.type === "directory" ? (
                    <Folder className="h-4 w-4 text-primary" />
                  ) : (
                    <FileText className="h-4 w-4 text-muted-foreground" />
                  )}
                  <span className={file.type === "directory" ? "text-primary cursor-pointer hover:underline" : "text-foreground"}>
                    {file.name}
                  </span>
                </TableCell>
                <TableCell className="text-muted-foreground font-mono text-sm">
                  {file.type === "directory" ? "--" : formatBytes(file.size)}
                </TableCell>
                <TableCell className="text-muted-foreground font-mono text-sm">
                  <div className="flex items-center gap-2">
                    <Clock className="h-3 w-3 opacity-50" />
                    {new Date(file.modifiedAt).toLocaleString()}
                  </div>
                </TableCell>
                <TableCell className="text-right">
                  <button className="text-muted-foreground hover:text-primary opacity-0 group-hover:opacity-100 transition-opacity p-2">
                    <ArrowRight className="h-4 w-4" />
                  </button>
                </TableCell>
              </TableRow>
            ))}
          </tbody>
        </Table>
      </ScrollArea>
    </div>
  );
}
