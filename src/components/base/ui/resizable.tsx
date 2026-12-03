import type { ComponentProps } from "react";
import { Group, Panel, Separator } from "react-resizable-panels";

function joinClasses(...classes: Array<string | undefined>) {
  return classes.filter(Boolean).join(" ");
}

export function ResizablePanelGroup({ className, ...props }: ComponentProps<typeof Group>) {
  return <Group className={joinClasses("resizable-panel-group", className)} {...props} />;
}

export function ResizablePanel(props: ComponentProps<typeof Panel>) {
  return <Panel {...props} />;
}

type ResizableHandleProps = ComponentProps<typeof Separator> & {
  withHandle?: boolean;
};

export function ResizableHandle({ children, className, withHandle = false, ...props }: ResizableHandleProps) {
  return (
    <Separator className={joinClasses("resizable-handle", className)} {...props}>
      {withHandle ? <div className="z-10 h-8 w-1 rounded-full bg-base-content/20" /> : children}
    </Separator>
  );
}
