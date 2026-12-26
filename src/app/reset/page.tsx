"use client";
import { useEffect, useState, type FormEvent } from "react";
import { AccountLayout } from "@/components/account-layout";
import { NewPasswordFields } from "@/features/account-panel";
import { request, message } from "@/lib/client";
export default function ResetPage() {
  const [token, setToken] = useState("");
  const [done, setDone] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  useEffect(() => {
    function read() {
      const key = location.hash.slice(1);
      setToken(/^[a-zA-Z0-9_-]{43}$/.test(key) ? key : "");
      setError("");
      setDone(false);
    }
    read();
    window.addEventListener("hashchange", read);
    return () => window.removeEventListener("hashchange", read);
  }, []);
  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const data = new FormData(e.currentTarget);
    if (data.get("password") !== data.get("confirm")) return setError("两次输入的新密码不一致");
    setBusy(true);
    setError("");
    try {
      await request("/api/auth/reset", "POST", { token, password: data.get("password") });
      history.replaceState(null, "", "/reset");
      setDone(true);
      setToken("");
    } catch (e) {
      setError(message(e));
    } finally {
      setBusy(false);
    }
  }
  return (
    <AccountLayout>
      <h1>{done ? "密码已重置" : "找回密码"}</h1>
      {done ? (
        <p className="lede">请在各设备用新密码重新登录。片单和登录名保持不变。</p>
      ) : !token ? (
        <p className="lede">
          请把邮箱或登录号发给邀请你的人，核实身份后向站点管理员索取一次性重置链接。打开完整链接即可设置新密码，链接有效期
          30 分钟。
        </p>
      ) : (
        <form className="login-form" onSubmit={submit}>
          <p>请确认这是管理员为你生成的链接。提交后所有设备都需要重新登录。</p>
          <NewPasswordFields />
          {error && (
            <p className="error" role="alert">
              {error}
            </p>
          )}
          <button type="submit" disabled={busy} className="btn primary">
            重置密码
          </button>
        </form>
      )}
      <a className="btn neutral guest-entry" href="/login">
        返回登录
      </a>
    </AccountLayout>
  );
}
