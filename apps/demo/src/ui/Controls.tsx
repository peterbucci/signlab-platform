import type { ComponentPropsWithoutRef, ReactNode } from "react";

import "./controls.css";

type ActionProps = ComponentPropsWithoutRef<"button"> & {
  variant?: "primary" | "secondary" | "choice" | "danger";
};

export function Button({
  variant = "secondary",
  className = "",
  type = "button",
  ...props
}: ActionProps) {
  return (
    <button {...props} type={type} className={`ui-action ui-${variant} ${className}`.trim()} />
  );
}

type MessageProps = {
  children: ReactNode;
  className?: string;
  tone?: "info" | "error";
};

export function Notice({ children, className, tone = "info" }: MessageProps) {
  return (
    <div role={tone === "error" ? "alert" : "status"} aria-atomic="true" className={className}>
      {children}
    </div>
  );
}

type DisclosureProps = ComponentPropsWithoutRef<"details"> & { label: string };

export function Disclosure({ label, children, className = "", ...props }: DisclosureProps) {
  return (
    <details {...props} className={`ui-details ${className}`.trim()}>
      <summary>{label}</summary>
      {children}
    </details>
  );
}
