import Link from "next/link";
import type { ComponentProps } from "react";

const variants = {
  primary: "border-accent bg-accent text-white hover:border-accent-hover hover:bg-accent-hover",
  secondary: "border-border bg-surface text-foreground hover:border-accent/40 hover:bg-background",
  ghost: "border-transparent text-muted hover:bg-accent-soft hover:text-accent",
};

type ButtonStyleProps = {
  variant?: keyof typeof variants;
  size?: "sm" | "md" | "icon";
};

function buttonStyles({ variant = "primary", size = "md" }: ButtonStyleProps) {
  const sizing = size === "icon" ? "size-11 p-0" : size === "sm" ? "min-h-11 px-3 py-1.5" : "min-h-11 px-4 py-2.5";
  return `inline-flex min-w-0 max-w-full shrink-0 items-center justify-center gap-2 wrap-anywhere rounded-lg border text-center text-sm font-medium leading-6 transition-colors duration-150 disabled:cursor-not-allowed disabled:opacity-50 ${sizing} ${variants[variant]}`;
}

export function Button({
  variant, size, className = "", type = "button", ...props
}: ComponentProps<"button"> & ButtonStyleProps) {
  return <button type={type} className={`${buttonStyles({ variant, size })} ${className}`} {...props} />;
}

export function ButtonLink({
  variant, size, className = "", ...props
}: ComponentProps<typeof Link> & ButtonStyleProps) {
  return <Link className={`${buttonStyles({ variant, size })} ${className}`} {...props} />;
}
