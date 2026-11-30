"use client";
import { useEffect, useState } from "react";
import { createAccountResource, emptyResource } from "@/lib/account/resource";
import { RECORDS_CHANGED_EVENT, SESSION_EXPIRED_EVENT } from "@/lib/account/client";

export function useAccountResource<T>(url: string, revision = 0) {
  const [state, setState] = useState(() => emptyResource<T>(url));
  const [reload, setReload] = useState(0);
  useEffect(() => {
    const controller = createAccountResource<T>(setState);
    const refresh = () => { void controller.load(url); };
    const expire = () => controller.expire();
    const visible = () => { if (document.visibilityState === "visible") refresh(); };
    refresh();
    window.addEventListener(SESSION_EXPIRED_EVENT, expire);
    window.addEventListener(RECORDS_CHANGED_EVENT, refresh);
    window.addEventListener("focus", refresh);
    window.addEventListener("pageshow", refresh);
    window.addEventListener("online", refresh);
    document.addEventListener("visibilitychange", visible);
    return () => {
      controller.dispose();
      window.removeEventListener(SESSION_EXPIRED_EVENT, expire);
      window.removeEventListener(RECORDS_CHANGED_EVENT, refresh);
      window.removeEventListener("focus", refresh);
      window.removeEventListener("pageshow", refresh);
      window.removeEventListener("online", refresh);
      document.removeEventListener("visibilitychange", visible);
    };
  }, [url, reload, revision]);
  return { ...(state.url === url ? state : emptyResource<T>(url)), retry: () => setReload((value) => value + 1) };
}
