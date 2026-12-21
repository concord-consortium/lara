import * as React from "react";

export interface ILogEntry {
  direction: "in" | "out";
  message: string;
  content: unknown;
}

export const MessageLog: React.FC<{ entries: ILogEntry[] }> = ({ entries }) => (
  <div className="padded monospace pre">
    {entries.map((entry, i) => (
      <div key={i}>{entry.direction === "in" ? "<-" : "->"} {entry.message} {JSON.stringify(entry.content)}</div>
    ))}
  </div>
);

export const useMessageLog = () => {
  const [entries, setEntries] = React.useState<ILogEntry[]>([]);
  const log = React.useCallback((direction: ILogEntry["direction"], message: string, content: unknown) => {
    setEntries(previous => [...previous, { direction, message, content }]);
  }, []);
  return { entries, log };
};
