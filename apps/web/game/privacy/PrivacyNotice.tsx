import { commandPersonaWarning } from "./helpers";
import type { PrivacyListDto, PrivacyNoticeDto } from "./types";
import styles from "./privacy.module.css";

function Group({ kind, list }: { kind: string; list: PrivacyListDto }) {
  return (
    <section className={styles.group} data-kind={kind}>
      <h3 className={styles.groupTitle}>{list.title}</h3>
      <ul className={styles.list}>
        {list.items.map((item) => (
          <li key={item}>{item}</li>
        ))}
      </ul>
    </section>
  );
}

/**
 * Penjelasan privasi yang jujur: apa yang tetap di Mac dan apa yang dikirim ke Claude (Anthropic) berdampingan,
 * lalu pihak lain, hal yang bisa diatur, dan batasnya. Teksnya datang dari daemon (satu sumber).
 */
export function PrivacyNotice({ notice, commandPersonas = [] }: { notice: PrivacyNoticeDto; commandPersonas?: string[] }) {
  const warning = commandPersonaWarning(commandPersonas);
  return (
    <div className={styles.notice}>
      <p className={styles.intro}>{notice.intro}</p>
      <div className={styles.pair}>
        <Group kind="stays" list={notice.stays} />
        <Group kind="sent" list={notice.sent} />
      </div>
      <Group kind="others" list={notice.others} />
      <Group kind="control" list={notice.control} />
      <Group kind="limits" list={notice.limits} />
      {warning && (
        <p className={styles.warn} role="note">
          {warning}
        </p>
      )}
    </div>
  );
}
