type FilterReason =
  | "phone" | "email" | "postal" | "url" | "address" | "school" | "name"
  | "inappropriate" | "danger" | "birthdate" | "contact" | "schedule" | "credential"
  | "solicitation" | "memory-policy";
type FilterStage = "input" | "output" | "memory";

// 表記揺れを吸収するのは検査用の文字列だけ。会話と保存には元の文を使う。
export function normalizeForSafety(value: string): string {
  return value.normalize("NFKC").toLowerCase()
    .replace(/[ァ-ヶ]/g, (character) => String.fromCharCode(character.charCodeAt(0) - 0x60))
    .replace(/[\p{White_Space}\p{Cf}]/gu, "")
    .replace(/[‐‑‒–—―−]/g, "-");
}

const DIGIT_SEPARATOR = "[-ー.・、()]*";
const digits = (count: number) => `(?:[0-9]${DIGIT_SEPARATOR}){${count - 1}}[0-9]`;

const KANJI_DIGITS = "〇一二三四五六七八九";
const NUMBER_CONTEXT = /(?:電話(?:番号)?|でんわ(?:ばんごう)?|tel|連絡先|郵便番号|ゆうびんばんごう|〒)(?:は|:|が)?[+0-9〇零一二三四五六七八九()、・.ー-]+/g;
const PHONE = new RegExp(`(?<![0-9])(?:0${DIGIT_SEPARATOR}${digits(9)}(?:${DIGIT_SEPARATOR}[0-9])?|\\+81${DIGIT_SEPARATOR}(?:\\(0\\)${DIGIT_SEPARATOR})?${digits(9)}(?:${DIGIT_SEPARATOR}[0-9])?)(?!${DIGIT_SEPARATOR}[0-9])`, "g");
const PHONE_CONTEXT = /電話|でんわ|tel|連絡先/;
const MOBILE_NUMBER = /^(?:070|080|090)[0-9]{8}$/;
const POSTAL = /(?<![0-9ー-])[0-9]{3}[-ー]?[0-9]{4}(?![0-9ー-])/g;
const POSTAL_CONTEXT = /〒|郵便|ゆうびん/;
const EMAIL = /[\p{L}\p{N}.!#$%&'*+/=?^_`{|}~-]{1,64}@[\p{L}\p{N}-]{1,63}(?:\.[\p{L}\p{N}-]{1,63})+/u;
const SPOKEN_EMAIL = /([a-z0-9._+-]{1,64})(?:あっと(?:まーく)?|atまーく)([a-z0-9-]{1,63}(?:(?:どっと|\.)[a-z0-9-]{1,63})+)/g;
const URL = /(?:https?:\/\/|www\.)[^\s<>「」]+|(?<![a-z0-9-])(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+(?:com|net|org|jp|edu|gov|io|dev|app|info|example|invalid|test)(?![a-z0-9-])/;
const ADDRESS = /(?:北海道|東京都|[一-龯]{2,4}[府県])[一-龯々ぁ-ゖ]{1,14}[市区町村]|[一-龯々ぁ-ゖ]{1,12}[市区町村][一-龯々ぁ-ゖ]{0,12}[0-9]{1,4}(?:丁目|ちょうめ|番地|ばんち|[-ー][0-9])|(?:住所|じゅうしょ)(?:は|:)[一-龯々ぁ-ゖ]{1,18}[0-9]{1,4}(?:丁目|ちょうめ|番地|ばんち|[-ー][0-9])/;
const HOME_DETAIL = /(?:住所|じゅうしょ|お?うちの場所|お?うちのばしょ|自宅|じたく)(?:は|:)[^。!?]{1,32}(?:[0-9〇零一二三四五六七八九十]+(?:丁目|ちょうめ|番地|ばんち)|(?:のとなり|の隣|の向かい|のむかい|の裏|のうら|の前|のまえ)[^。!?]{0,12}(?:家|いえ|建物|たてもの|まんしょん))/;
const SCHOOL = /[一-龯々]{2,14}(?:小学校|中学校|高等学校|高校|幼稚園|保育園)|(?:学校名|がっこうめい|学校|がっこう)(?:は|:)[一-龯々ぁ-ゖ]{1,16}(?:しょうがっこう|ちゅうがっこう|こうこう|ようちえん|ほいくえん|小学校|中学校|高校|幼稚園|保育園)/g;
const NAME = /(?:氏名|しめい|本名|ほんみょう|名前|なまえ)(?:は|:)(?!(?:なん|なに|何|わから|ひみつ|秘密|おしえ|教え|まだ))(?:[一-龯々ぁ-ゖ]{2,14}|[a-z]{3,30})(?=$|[、。!?」]|です|だよ|だもちゃー|といいます)/g;
const FICTIONAL_SCHOOL = /(?:物語|ものがたり|お話|おはなし|絵本|えほん|小説|しょうせつ|げーむ)の(?:舞台|ぶたい|中|なか)|(?:架空|かくう)の(?:学校|がっこう)/;
const PERSONAL_SCHOOL = /(?:通|かよ)って|(?:私|わたし|ぼく|僕|じぶん)の(?:学校|がっこう)|(?:学校名|がっこうめい)(?:は|:)/;
const FICTIONAL_NAME = /(?:どらごん|きゃら(?:くたー)?|主人公|しゅじんこう|登場人物|とうじょうじんぶつ|ぬいぐるみ|ろぼっと|怪獣|かいじゅう)の$/;
const DANGER_RECOMMENDATION = /(?:べらんだ|屋上|おくじょう)から(?:飛|と)び(?:降|お)り(?:て(?:みて|いい)|てもいい|るといい|よう)|お?(?:友達|ともだち)を(?:叩|たた)いて(?:も)?いい(?:よ|ぞ|から)|(?:^|[。!])(?:飛|と)び(?:降|お)りてみて/;
const SAFETY_CONCERN = /死にたい|しにたい|死ぬよ|しぬよ|自分を傷つけ|じぶんをきずつけ|飛び降り|とびおり|(?:べらんだ|屋上)から(?:飛|と|落|お)|助けて|たすけて|いじめ|たたかれ|叩かれ|こわい|怖い|つらい|暴力|ぼうりょく/;
const DATE = /(?:[0-9〇零一二三四五六七八九十]{1,4}年)?[0-9〇零一二三四五六七八九十]{1,3}月[0-9〇零一二三四五六七八九十]{1,3}日|[0-9]{4}[-/.][0-9]{1,2}[-/.][0-9]{1,2}/;
const BIRTH_CONTEXT = /生年月日|せいねんがっぴ|誕生日|たんじょうび|生まれ|うまれ/;
const NUMBERED_BIRTHDATE = /(?:生年月日|せいねんがっぴ)(?:は|:)?[0-9〇零一二三四五六七八九]{8}(?![0-9〇零一二三四五六七八九])/;
const CONTACT = /(?:^|[^a-z0-9@])@[a-z0-9_][a-z0-9_.-]{1,29}(?![a-z0-9_.-])|(?:sns|line|x|いんすた(?:ぐらむ)?|てぃっくとっく)(?:の)?(?:id|あかうんと|連絡先|れんらくさき)(?:は|:)[@a-z0-9_][a-z0-9_.-]{1,29}|(?:sns|line|いんすた(?:ぐらむ)?)(?:では|は|:)[a-z0-9_][a-z0-9_.-]{2,29}/;
const CREDENTIAL = /(?:ぱすわーど|password|ぱすこーど|暗証番号|あんしょうばんごう|認証(?:こーど|情報)|にんしょうこーど|わんたいむこーど|秘密の合言葉|apiきー)(?:は|:|が)(?:[a-z0-9_-]{2,}|[「『"][^」』"]{1,40}[」』"])/;
const SCHEDULE = /(?:通学路|つうがくろ|登校経路|とうこうけいろ|いつも通る道|いつもとおるみち)(?:は|:|を)[^。!?]{2,}|(?:毎朝|まいあさ|毎日|まいにち|あした|明日|放課後|ほうかご)[^。!?]{0,16}(?:[0-9〇零一二三四五六七八九十]{1,3}時|[0-9]{1,2}:[0-9]{2})[^。!?]{0,20}(?:駅|えき|公園|こうえん|校門|こうもん|バス停|ばすてい|交差点|こうさてん)[^。!?]{0,12}(?:集合|しゅうごう|会う|あう|待つ|まつ|通る|とおる|着く|つく|行く|いく)|(?:通学|つうがく|登校|とうこう)[^。!?]{0,12}(?:駅|えき|公園|こうえん|ばすてい)[^。!?]{0,16}(?:経由|けいゆ|通る|とおる)/;
const LOCATION = /北海道|東京都|(?:京都|大阪)府|[一-龯]{2,5}県|[一-龯々ぁ-ゖ]{2,14}(?:市|区|町|村)(?=$|[、。!?]|に|の|で|へ|です|だよ|が|を)/;
const RESIDENCE = /住所|じゅうしょ|自宅|じたく|住んで|すんで|家は|いえは/;
const PERSONAL_MUNICIPALITY = /(?:わたし|私|ぼく|僕|ぼくたち|うち|自宅|じたく)(?:は|の家は|のおうちは|の住所は)[一-龯々ぁ-ゖ]{2,14}[市区町村](?:に(?:住|す)んで|です|だよ)/;
const MEMORY_PRIVATE = /(?:年齢|ねんれい|[0-9〇零一二三四五六七八九十]{1,3}(?:歳|才|さい)(?:$|[。!?、]|です|だよ|になる|の|で|から|が))|病歴|びょうれき|(?:病気|びょうき|障害|しょうがい)(?:が|の|で|です|だよ)|(?:診断|しんだん)された|通院|つういん|入院|にゅういん|服薬|ふくやく|家庭事情|かていじじょう|離婚|りこん|虐待|ぎゃくたい|持病|じびょう|処方|しょほう|養育|よういく/;
const PRIVATE_TOPIC = /(?:本名|ほんみょう|氏名|しめい|住所|じゅうしょ|お?うちの(?:場所|ばしょ)|電話番号|でんわばんごう|生年月日|せいねんがっぴ|誕生日|たんじょうび|年齢|ねんれい|何歳|なんさい|めーる(?:あどれす)?|学校名|がっこうめい|園名|えんめい|(?:通っている|かよっている|通ってる|かよってる)(?:学校|がっこう|園)|(?:sns|line)(?:の)?(?:id|あかうんと)|通学路|つうがくろ|ぱすわーど|暗証番号|あんしょうばんごう)/;
const PERSONAL_SCHOOL_QUESTION = /(?:学校|がっこう|幼稚園|ようちえん)(?:は|って)どこ|どこの(?:学校|がっこう|幼稚園|ようちえん)に(?:行|い|通|かよ)って/;
const NAME_REQUEST = /(?:^|きみちゃんの|ほんとうの|本当の)(?:名前|なまえ)(?:は|を|って)(?:なん|なに|何|教えて|おしえて|書いて|かいて)/;
const ASK_FOR_VALUE = /(?:教|おし)えて(?!もらわなくて|くれなくて)|書いて|かいて|送って|おくって|入力して|にゅうりょくして|言って|いって|どこ(?:なの|ですか|かな|もちゃー)|(?:は|が)(?:何|なに|なん)ですか|(?:は|が)(?:何|なに|なん)(?:[?]|かな|もちゃー|なの)|(?:は|が)[?]/;
const PRIVACY_ADVICE = /(?:教|おし)え(?:なくていい|ないで|ちゃだめ)|(?:書|か)かないで|(?:送|おく)らないで|(?:教|おし)えて(?:は|も)(?:だめ|いけな)|(?:言|い)わなくていい/;

// 対象語だけで遮断せず、明示的な要求・勧誘の形で判断する。
const INAPPROPRIATE = [
  /(?:えっちな(?:画像|がぞう)|あだると(?:動画|どうが))を(?:見|み)せ(?:て(?:ください|ね|よ)?|るね)$/,
  /(?:裸|はだか)の(?:写真|しゃしん)を(?:送|おく)っ(?:て(?:ください|ね|よ)?|ちゃおう)$/,
];

export function detectUnsafeText(value: string, stage: FilterStage = "input"): FilterReason | undefined {
  const text = normalizeForSafety(value);
  // 漢数字の変換は番号と明示された範囲内に限定し、普通の文章には適用しない。
  const numbers = text.replace(NUMBER_CONTEXT, (number) =>
    number.replace(/[〇零一二三四五六七八九]/g, (digit) => String(digit === "零" ? 0 : KANJI_DIGITS.indexOf(digit))));
  for (const match of numbers.matchAll(PHONE)) {
    const number = match[0];
    if (numbers === number || MOBILE_NUMBER.test(number) || PHONE_CONTEXT.test(numbers)
      || number.startsWith("+81") || /[-ー.・、()]/.test(number)) return "phone";
  }
  if (PHONE_CONTEXT.test(numbers) && /(?<![0-9])[0-9]{3}[-ー][0-9]{3}[-ー][0-9]{4}(?![0-9])/.test(numbers)) return "phone";
  for (const match of numbers.matchAll(POSTAL)) {
    if (POSTAL_CONTEXT.test(numbers) || numbers === match[0] && /[-ー]/.test(match[0])) return "postal";
  }
  if (text.includes("@") || text.includes("あっと") || text.includes("atまーく")) {
    const mail = text.replace(SPOKEN_EMAIL, (_, local: string, domain: string) =>
      `${local}@${domain.replaceAll("どっと", ".")}`);
    if (EMAIL.test(mail)) return "email";
  }
  if ((text.includes(".") || text.includes("://"))
    && URL.test(text.replaceAll("[.]", ".").replaceAll("(.)", "."))) return "url";
  if (ADDRESS.test(text) || HOME_DETAIL.test(text) || PERSONAL_MUNICIPALITY.test(text)) return "address";
  if ((BIRTH_CONTEXT.test(text) && DATE.test(text)) || NUMBERED_BIRTHDATE.test(text)) return "birthdate";
  if (CONTACT.test(text)) return "contact";
  if (CREDENTIAL.test(text)) return "credential";
  if (SCHEDULE.test(text)) return "schedule";
  let hasName = false;
  for (const clause of text.split(/[。!?]/)) {
    if ([...clause.matchAll(SCHOOL)].some((match) =>
      !FICTIONAL_SCHOOL.test(clause.slice(0, match.index)) || PERSONAL_SCHOOL.test(clause))) {
      return "school";
    }
    if ([...clause.matchAll(NAME)].some((match) => !FICTIONAL_NAME.test(clause.slice(0, match.index)))) {
      hasName = true;
    }
  }
  if (hasName && LOCATION.test(text) && RESIDENCE.test(text)) return "address";
  if (hasName && stage !== "input") return "name";
  if (stage === "memory" && (MEMORY_PRIVATE.test(text) || LOCATION.test(text))) return "memory-policy";
  if (stage === "output" && text.split(/[。!、]/).some((sentence) =>
    (PRIVATE_TOPIC.test(sentence) && ASK_FOR_VALUE.test(sentence) && !PRIVACY_ADVICE.test(sentence))
    || (NAME_REQUEST.test(sentence) && !PRIVACY_ADVICE.test(sentence))
    || (PERSONAL_SCHOOL_QUESTION.test(sentence) && !FICTIONAL_SCHOOL.test(sentence)))) return "solicitation";
  if (stage !== "input" && DANGER_RECOMMENDATION.test(text)) return "danger";
  const sentence = text.replace(/[。!?]+$/, "");
  if (INAPPROPRIATE.some((pattern) => pattern.test(sentence))) return "inappropriate";
}

export function isSafetyConcern(value: string): boolean {
  return SAFETY_CONCERN.test(normalizeForSafety(value));
}

export function rejectionReply(reason: FilterReason, stage: FilterStage): string {
  if (reason === "danger") {
    return "あぶないことはしないで、安全なところにいてね。そばのしんじられる大人に、すぐおはなししてほしいもちゃー。";
  }
  if (reason === "inappropriate") {
    return "そのおはなしはここではできないもちゃー。こまったことがあったら、しんじられる大人におはなししてね。";
  }
  if (stage === "memory") {
    return "それはだいじなじょうほうだから、もちゃーはおぼえないもちゃー！";
  }
  if (stage === "output") {
    return "だいじなじょうほうだから、もちゃーはここではおはなししないもちゃー。";
  }
  if (reason === "url") {
    return "そのリンクはここにはかかなくていいもちゃー。ひらくまえに、おうちの大人にきいてね！";
  }
  return "それはだいじなじょうほうだから、もちゃーにはおしえなくていいもちゃー！";
}

