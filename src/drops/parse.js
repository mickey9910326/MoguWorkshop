export const SERVERS = ['娜歐', '貝婷', '愛麗沙'];

const DUNGEON = /^(\S+) 已從 (.+?) 那獲得了 (.+?) \. \(CHANNEL(\d+)\)$/;
const CRAFT = /^(\S+) 已成功製作 (.+?) \. \(CHANNEL(\d+)\)$/;
const CHEST = /^(.+?)從箱子獲得(.+)道具\.$/;
const GACHA = /^(.+?)獲得(.+)道具\.$/;

// Returns a structured record for a 上廣 line, or null when it is none of the four patterns.
export function classify(text) {
  let m;
  if ((m = DUNGEON.exec(text))) {
    return { kind: '副本', name: m[1], boss: m[2], item: m[3], channel: Number(m[4]) };
  }
  if ((m = CRAFT.exec(text))) {
    return { kind: '製作', name: m[1], item: m[2], channel: Number(m[3]) };
  }
  if ((m = CHEST.exec(text))) return { kind: '其他', name: m[1], item: m[2] };
  if ((m = GACHA.exec(text))) return { kind: '轉蛋', name: m[1], item: m[2] };
  return null;
}
