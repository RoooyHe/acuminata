import type { ReactNode } from "react";
import { Card } from "../../components/ui/card";
import { topics, type Topic } from "./settings-index";

export function SettingsCard({
  topic,
  hidden,
  action,
  children,
}: {
  topic: Topic;
  hidden: boolean;
  action?: ReactNode;
  children?: ReactNode;
}) {
  return (
    <Card
      hidden={hidden}
      id={"setting-" + topic}
      tabIndex={-1}
      aria-labelledby={"setting-title-" + topic}
      className="gap-3 p-4 rounded-lg outline-none focus:border-iris/60 [&_input]:text-[13px] md:[&_input]:text-[13px]"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 id={"setting-title-" + topic} className="text-[15px] font-medium tracking-tight">
          {topics[topic][1]}
        </h3>
        {action}
      </div>
      {children}
    </Card>
  );
}
