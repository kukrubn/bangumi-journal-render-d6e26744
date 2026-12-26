import { AppError } from "./library.ts";
export const avatars = ["🍃", "🌙", "🐋", "🌸", "🪐", "🦊", "🐈", "🍙", "🎧", "🍵", "🐼", "🌊"];
export type Profile = { nickname: string; avatar: string };
export const defaultProfile: Profile = { nickname: "", avatar: avatars[0] };
export function cleanProfile(input: Record<string, unknown>): Profile {
  const { nickname, avatar } = input;
  if (
    typeof nickname !== "string" ||
    [...nickname.trim()].length > 24 ||
    /[\x00-\x1f\x7f]/.test(nickname)
  )
    throw new AppError(422, "昵称最多 24 个字，请去掉换行和控制字符");
  if (
    typeof avatar !== "string" ||
    (!avatars.includes(avatar) &&
      (avatar.length > 65536 || !/^data:image\/jpeg;base64,\/9j\/[a-zA-Z0-9+/]+=*$/.test(avatar)))
  )
    throw new AppError(422, "请选择预设头像或重新上传较小的图片");
  return { nickname: nickname.trim(), avatar };
}
