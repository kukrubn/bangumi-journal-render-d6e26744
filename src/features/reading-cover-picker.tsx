"use client";
import { useId, useState } from "react";
import { BookImage, ImagePlus, RotateCcw, X } from "lucide-react";
import { prepareBookCover } from "./reading-image";
import "./reading-cover-picker.css";

type Props = {
  linked: string | null;
  custom?: string;
  onChange: (cover?: string) => void;
  busy: boolean;
  processing: boolean;
  onProcessing: (processing: boolean) => void;
};
export function BookCoverPicker({
  linked,
  custom,
  onChange,
  busy,
  processing,
  onProcessing,
}: Props) {
  const [failed, setFailed] = useState<string | null>(null);
  const [problem, setProblem] = useState("");
  const hint = useId();
  const src = custom || linked;
  async function select(file: File) {
    if (processing || busy) return;
    setProblem("");
    onProcessing(true);
    try {
      const result = await prepareBookCover(file);
      setFailed(null);
      onChange(result);
    } catch (error) {
      setProblem(
        error instanceof Error && !(error instanceof DOMException)
          ? error.message
          : "无法处理图片，请换一张重试。",
      );
    } finally {
      onProcessing(false);
    }
  }
  function reset() {
    setProblem("");
    setFailed(null);
    onChange();
  }
  return (
    <fieldset className="book-cover-picker" disabled={busy || processing} aria-busy={processing}>
      <legend>作品封面</legend>
      <div className="book-cover-picker-body">
        <span className="book-cover-preview">
          {src && src !== failed ? (
            <img
              key={src}
              src={src}
              referrerPolicy="no-referrer"
              alt="作品封面预览"
              onError={() => setFailed(src)}
            />
          ) : (
            <BookImage size={27} aria-hidden="true" />
          )}
        </span>
        <div>
          <div className="book-cover-actions">
            <label className="btn small neutral">
              <ImagePlus size={16} />
              {custom ? "更换图片" : "选择图片"}
              <input
                type="file"
                name="coverFile"
                aria-label="选择封面图片"
                aria-describedby={hint}
                accept="image/jpeg,image/png,image/webp"
                onChange={(e) => {
                  const file = e.currentTarget.files?.[0];
                  e.currentTarget.value = "";
                  if (file) void select(file);
                }}
              />
            </label>
            {custom && (
              <button type="button" className="reading-link" onClick={reset}>
                {linked ? (
                  <>
                    <RotateCcw size={15} />
                    恢复原封面
                  </>
                ) : (
                  <>
                    <X size={15} />
                    清空封面
                  </>
                )}
              </button>
            )}
          </div>
          <p role="status">
            {processing
              ? "正在处理图片…"
              : src && src === failed
                ? "暂时无法预览封面"
                : custom
                  ? "已选自定义封面"
                  : linked
                    ? "使用链接封面"
                    : "可选本机图片"}
          </p>
          <p className="hint" id={hint}>
            JPG、PNG 或 WebP，限 8 MB。居中裁成竖版后随作品保存。
          </p>
        </div>
      </div>
      {problem && (
        <p role="alert" className="error">
          {problem}
        </p>
      )}
    </fieldset>
  );
}
