import * as React from "react";

// Guidance and AI text is plain text in which **bold** is the only markup.
export const BoldText: React.FC<{ text: string }> = ({ text }) => (
  <>
    {text.split("**").map((part, i) => i % 2 === 1 ? <strong key={i}>{part}</strong> : part)}
  </>
);
