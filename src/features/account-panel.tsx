"use client";
import { useEffect, useState, useSyncExternalStore, type FormEvent } from "react";
import { CloudCheck, CloudOff, LoaderCircle, Copy } from "lucide-react";
import { subscribeSync, syncState } from "@/lib/sync-status";
import { message, request } from "@/lib/client";
import { displayLoginName } from "@/lib/domain/member-login";
import { avatars, defaultProfile, type Profile } from "@/lib/domain/profile";
import { AppError } from "@/lib/domain/library";
import "./account-panel.css";
import { useCloud, useCloudState, useNav } from "./cloud";

function Avatar({ value }: { value: string }) {
  return (
    <span className="profile-avatar" aria-hidden="true">
      {value.startsWith("data:image/jpeg;base64,") ? <img alt="" src={value} /> : value}
    </span>
  );
}
export function Identity({
  email,
  guest,
  unconfirmed,
}: {
  email: string;
  guest: boolean;
  unconfirmed?: boolean;
}) {
  const cloud = useCloudState();
  const navigate = useNav();
  const [localProfile, setProfile] = useState(defaultProfile);
  const profile = cloud?.data?.owner.profile ?? localProfile;
  const status = useSyncExternalStore(subscribeSync, syncState, () => "正在同步");
  useEffect(() => {
    if (!guest) return;
    let generation = 0;
    const receive = (e: Event) => {
      generation++;
      setProfile((e as CustomEvent<Profile>).detail);
    };
    function refresh() {
      const current = ++generation;
      void request<{ profile?: Profile }>("/api/account")
        .then((data) => {
          if (generation === current) setProfile(data.profile ?? defaultProfile);
        })
        .catch(() => {});
    }
    refresh();
    window.addEventListener("journal-profile", receive);
    window.addEventListener("online", refresh);
    window.addEventListener("focus", refresh);
    return () => {
      generation++;
      window.removeEventListener("journal-profile", receive);
      window.removeEventListener("online", refresh);
      window.removeEventListener("focus", refresh);
    };
  }, [email, guest]);
  const label = guest
    ? "本机片单"
    : cloud?.pending.some((p) => p.failure)
      ? "同步冲突"
      : cloud?.pending.length
        ? (cloud.offline ? "离线 · " : "") + cloud.pending.length + " 项待传"
        : cloud?.offline
          ? "离线浏览"
          : cloud?.error
            ? "网络异常"
            : cloud?.busy
              ? "正在同步"
              : status === "已同步" && unconfirmed
                ? "进度待确认"
                : status;
  const name = profile.nickname || (guest ? "" : displayLoginName(email));
  return (
    <div className="account-identity">
      <span
        role="status"
        className={"sync-label" + (label === "网络异常" || label === "进度待确认" ? " failed" : "")}
      >
        {!guest &&
          (label === "正在同步" ? (
            <LoaderCircle className="spin" size={14} />
          ) : label === "已同步" ? (
            <CloudCheck size={15} />
          ) : (
            <CloudOff size={15} />
          ))}
        {label}
      </span>
      <a
        href={guest ? "/guest/settings" : "/settings"}
        onClick={(e) => navigate(e, "settings")}
        aria-label={"个人设置 " + name}
        title={name}
      >
        <Avatar value={profile.avatar} />
        <span className="account">{name}</span>
      </a>
    </div>
  );
}

async function photo(file: File) {
  if (file.size > 6 * 1024 * 1024 || !["image/jpeg", "image/png", "image/webp"].includes(file.type))
    throw new AppError(422, "请选择不超过 6 MB 的 JPG、PNG 或 WebP 图片");
  const img = await createImageBitmap(file).catch(() => {
    throw new AppError(422, "图片读取失败，请换一张图片");
  });
  try {
    const size = Math.min(img.width, img.height);
    const canvas = document.createElement("canvas");
    canvas.width = canvas.height = 160;
    const context = canvas.getContext("2d")!;
    context.fillStyle = "#fff";
    context.fillRect(0, 0, 160, 160);
    context.drawImage(img, (img.width - size) / 2, (img.height - size) / 2, size, size, 0, 0, 160, 160);
    return canvas.toDataURL("image/jpeg", 0.84);
  } finally {
    img.close();
  }
}
export function ProfilePanel() {
  const cloud = useCloud();
  const [profile, setProfile] = useState<Profile | undefined>(
    () => cloud?.engine.get().data?.owner.profile,
  );
  const [busy, setBusy] = useState(false);
  const [feedback, setFeedback] = useState("");
  const [error, setError] = useState("");
  useEffect(() => {
    if (cloud) return;
    const controller = new AbortController();
    request<{ profile?: Profile }>("/api/account", "GET", undefined, controller.signal)
      .then((r) => {
        if (!controller.signal.aborted) setProfile(r.profile);
      })
      .catch((e) => {
        if (!controller.signal.aborted) setError(message(e));
      });
    return () => controller.abort();
  }, [cloud]);
  async function save(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError("");
    setFeedback("");
    try {
      const result = await request<{ profile: Profile }>("/api/account", "PATCH", profile);
      setProfile(result.profile);
      window.dispatchEvent(new CustomEvent("journal-profile", { detail: result.profile }));
      setFeedback("个人资料已保存");
    } catch (e) {
      setError(message(e));
    } finally {
      setBusy(false);
    }
  }
  if (!profile)
    return error ? (
      <p className="error" role="alert">
        {error}
      </p>
    ) : null;
  return (
    <form className="fields profile-form" onSubmit={save} onChange={() => setFeedback("")}>
      <fieldset disabled={busy} className="fields">
        <div className="profile-preview">
          <Avatar value={profile.avatar} />
          <label>
            个人昵称
            <input
              maxLength={24}
              placeholder="留空使用默认显示名"
              value={profile.nickname}
              onChange={(e) => setProfile({ ...profile, nickname: e.target.value })}
            />
          </label>
        </div>
        <div className="avatar-options" role="group" aria-label="预设头像">
          {avatars.map((a) => (
            <button
              type="button"
              key={a}
              aria-label={"选择头像 " + a}
              aria-pressed={profile.avatar === a}
              onClick={() => {
                setProfile({ ...profile, avatar: a });
                setFeedback("");
                setError("");
              }}
            >
              {a}
            </button>
          ))}
        </div>
        <label>
          上传头像（居中裁剪，最多 6 MB）
          <input
            type="file"
            accept="image/jpeg,image/png,image/webp"
            onChange={async (e) => {
              const file = e.target.files?.[0];
              e.target.value = "";
              if (!file) return;
              setBusy(true);
              setError("");
              try {
                setProfile({ ...profile, avatar: await photo(file) });
              } catch (err) {
                setError(message(err));
              } finally {
                setBusy(false);
              }
            }}
          />
        </label>
        <button className="btn primary" type="submit">
          保存个人资料
        </button>
      </fieldset>
      {error && (
        <p className="error" role="alert">
          {error}
        </p>
      )}
      {feedback && <p role="status">{feedback}</p>}
    </form>
  );
}

export function PasswordPanel({ issue = false }: { issue?: boolean }) {
  const cloud = useCloud();
  const [busy, setBusy] = useState(false);
  const [feedback, setFeedback] = useState("");
  const [error, setError] = useState("");
  const [url, setUrl] = useState("");
  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const form = e.currentTarget,
      values = new FormData(form);
    setFeedback("");
    setError("");
    setUrl("");
    if (!issue && values.get("password") !== values.get("confirm"))
      return setError("两次输入的新密码不一致");
    setBusy(true);
    try {
      const data = await request<{ token?: string; expires: string }>("/api/account", "POST", {
        action: issue ? "issue" : "change",
        login: values.get("login"),
        current: values.get("current"),
        password: values.get("password"),
      });
      if (issue && data.token) {
        setUrl(location.origin + "/reset#" + data.token);
        setFeedback(
          "仅发给 " +
            String(values.get("login")) +
            " 本人，有效至 " +
            new Date(data.expires).toLocaleString("zh-CN") +
            "。",
        );
      } else {
        cloud?.engine.rotated();
        setFeedback("密码已更新，其他设备需要重新登录。");
      }
      form.reset();
    } catch (e) {
      setError(message(e));
    } finally {
      setBusy(false);
    }
  }
  return (
    <details
      className="profile-security"
      onToggle={(e) => {
        if (!e.currentTarget.open) {
          setUrl("");
          setError("");
          setFeedback("");
          e.currentTarget.querySelector("form")?.reset();
        }
      }}
    >
      <summary>{issue ? "为账号生成重置链接" : "修改密码"}</summary>
      <form className="fields" onSubmit={submit}>
        {issue && (
          <>
            <p>请先核实身份。每个账号只保留最新链接，30 分钟内可使用一次。</p>
            <label>
              对方邮箱或登录号
              <input name="login" autoComplete="off" required maxLength={254} />
            </label>
          </>
        )}
        <label>
          {issue ? "管理员当前密码" : "当前密码"}
          <input type="password" name="current" autoComplete="current-password" required />
        </label>
        {!issue && <NewPasswordFields />}
        <button type="submit" className="btn neutral" disabled={busy}>
          {issue ? "生成一次性链接" : "确认修改密码"}
        </button>
      </form>
      {error && (
        <p className="error" role="alert">
          {error}
        </p>
      )}
      {feedback && <p role="status">{feedback}</p>}
      {url && (
        <div className="fields">
          <input readOnly aria-label="一次性重置链接" value={url} onFocus={(e) => e.target.select()} />
          <button
            className="btn neutral"
            onClick={async () => {
              try {
                await navigator.clipboard.writeText(url);
                setFeedback("链接已复制，请单独发给账号本人。");
              } catch {
                setError("请选中链接并手动复制");
              }
            }}
          >
            <Copy size={15} />
            复制重置链接
          </button>
        </div>
      )}
    </details>
  );
}
export function NewPasswordFields() {
  return (
    <>
      <label>
        新密码
        <input
          type="password"
          autoComplete="new-password"
          required
          name="password"
          minLength={8}
          placeholder="至少 8 个字符"
        />
      </label>
      <label>
        确认新密码
        <input type="password" autoComplete="new-password" required name="confirm" minLength={8} />
      </label>
    </>
  );
}
