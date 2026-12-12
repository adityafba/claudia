import type { HTMLAttributes } from "react";
import styles from "./ui.module.css";

export interface PanelProps extends HTMLAttributes<HTMLElement> {
  as?: "div" | "section" | "aside" | "li";
}

/** Panel kaca gelap (blur 18 px, garis 1 px, sudut besar); latar padat bila blur tidak didukung. */
export function Panel({ as: Tag = "div", className, ...rest }: PanelProps) {
  return <Tag className={className ? `${styles.panel} ${className}` : styles.panel} {...rest} />;
}
