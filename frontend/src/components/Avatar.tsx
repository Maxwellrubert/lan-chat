import { cn, initials } from "../lib/utils";

interface AvatarProps {
  name: string;
  color: string;
  size?: "sm" | "md" | "lg";
  online?: boolean;
  showPresence?: boolean;
  className?: string;
}

const SIZES = {
  sm: "h-8 w-8 text-[11px]",
  md: "h-11 w-11 text-sm",
  lg: "h-14 w-14 text-lg",
};

export function Avatar({
  name,
  color,
  size = "md",
  online = false,
  showPresence = false,
  className,
}: AvatarProps) {
  return (
    <div className={cn("relative shrink-0", className)}>
      <div
        className={cn(
          "flex items-center justify-center rounded-full font-semibold text-white/95 shadow-inner select-none",
          SIZES[size],
        )}
        style={{ backgroundColor: color }}
        aria-hidden
      >
        {initials(name)}
      </div>
      {showPresence && (
        <span
          className={cn(
            "absolute -right-0.5 -bottom-0.5 rounded-full border-2 border-panel",
            size === "lg" ? "h-4 w-4" : "h-3 w-3",
            online ? "bg-accent" : "bg-slate-500",
          )}
          title={online ? "online" : "offline"}
        />
      )}
    </div>
  );
}
