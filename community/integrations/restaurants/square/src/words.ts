/** What the order page says, in the languages of the countries Square takes payments in. Times and money come from Intl. */
import type { State } from "./state.ts";

export type Words = {
  /** What happened, and what it means for the customer. `shop` is its name. */
  states: Record<State, (shop: string) => [string, string]>;
  code: string;
  /** `day`: `today`, or a date as Intl writes it. `time`: a time, or `about` one. */
  pickup: (day: string, time: string) => string;
  today: string;
  about: (time: string) => string;
  directions: string;
  call: string;
  progress: string;
  steps: { paid: string; made: string; ready: string; done: string };
  order: string;
  total: string;
  tip: (amount: string) => string;
  pay: string;
  refresh: string;
  silent: [string, string];
  /** The shop disconnected, or took its permission back at Square. */
  left: [string, string];
  gone: [string, string];
};

const en: Words = {
  states: {
    held: () => ["Waiting for your payment", "Square has not confirmed it yet. If you have just paid, this takes a few seconds."],
    confirmed: (shop) => ["Your order is in", `It is paid. ${shop} will have it ready in time.`],
    accepted: () => ["Your order is being made", "This page tells you when it is ready."],
    ready: () => ["Ready to pick up", "Say your name and your code at the counter."],
    completed: () => ["Picked up", "Thank you, and see you soon."],
    declined: (shop) => ["Your order cannot be made", `Call ${shop} to get your money back.`],
    cancelled: () => ["Your order was cancelled", "Call the shop with any question about your money."],
    released: () => ["This order was not paid for", "Nothing was charged. To order again, ask for a new price in your chat."],
  },
  code: "Your code",
  pickup: (day, time) => `Pickup ${day}, ${time}`,
  today: "today",
  about: (time) => `about ${time}`,
  directions: "Directions",
  call: "Call",
  progress: "Progress",
  steps: { paid: "Paid", made: "Being made", ready: "Ready", done: "Picked up" },
  order: "Your order",
  total: "Total paid",
  tip: (amount) => `with a tip of ${amount}`,
  pay: "Go to the payment page",
  refresh: "Look again",
  silent: ["We cannot look right now", "Your order is not affected. This page tries again by itself."],
  left: ["We can no longer follow this order", "If you have paid, the shop has your order. Say your name and your code at the counter."],
  gone: ["This page is no longer available", "An order's page ends a day after the pickup. Your receipt from Square stays with you."],
};

const fr: Words = {
  states: {
    held: () => ["En attente de votre paiement", "Square ne l’a pas encore confirmé. Si vous venez de payer, cela prend quelques secondes."],
    confirmed: (shop) => ["Commande reçue", `Elle est payée. ${shop} la prépare pour l’heure prévue.`],
    accepted: () => ["Votre commande est en préparation", "Cette page vous dira quand elle est prête."],
    ready: () => ["Votre commande est prête", "Donnez votre nom et votre code au comptoir."],
    completed: () => ["Commande retirée", "Merci et à bientôt."],
    declined: (shop) => ["Votre commande ne peut pas être préparée", `Appelez ${shop} pour être remboursé.`],
    cancelled: () => ["Votre commande a été annulée", "Pour toute question sur votre argent, appelez le commerce."],
    released: () => ["Cette commande n’a pas été payée", "Rien n’a été débité. Pour commander à nouveau, demandez un nouveau prix dans votre conversation."],
  },
  code: "Votre code",
  pickup: (day, time) => `Retrait ${day}, ${time}`,
  today: "aujourd’hui",
  about: (time) => `vers ${time}`,
  directions: "Itinéraire",
  call: "Appeler",
  progress: "Suivi",
  steps: { paid: "Payée", made: "En préparation", ready: "Prête", done: "Retirée" },
  order: "Votre commande",
  total: "Total payé",
  tip: (amount) => `dont ${amount} de pourboire`,
  pay: "Aller à la page de paiement",
  refresh: "Actualiser",
  silent: ["Impossible de vérifier pour le moment", "Votre commande n’est pas concernée. Cette page réessaie toute seule."],
  left: ["Nous ne pouvons plus suivre cette commande", "Si vous avez payé, le commerce a bien votre commande. Donnez votre nom et votre code au comptoir."],
  gone: ["Cette page n’est plus disponible", "La page d’une commande s’arrête un jour après le retrait. Vous gardez le reçu de Square."],
};

const es: Words = {
  states: {
    held: () => ["Esperando tu pago", "Square aún no lo ha confirmado. Si acabas de pagar, tarda unos segundos."],
    confirmed: (shop) => ["Pedido recibido", `Está pagado. ${shop} lo tendrá listo a tiempo.`],
    accepted: () => ["Están preparando tu pedido", "Esta página te avisará cuando esté listo."],
    ready: () => ["Tu pedido está listo", "Di tu nombre y tu código en el mostrador."],
    completed: () => ["Pedido recogido", "Gracias y hasta pronto."],
    declined: (shop) => ["No pueden preparar tu pedido", `Llama a ${shop} para que te devuelvan el dinero.`],
    cancelled: () => ["Tu pedido se ha cancelado", "Si tienes preguntas sobre tu dinero, llama a la tienda."],
    released: () => ["Este pedido no se ha pagado", "No se ha cobrado nada. Para volver a pedir, pide un precio nuevo en tu chat."],
  },
  code: "Tu código",
  pickup: (day, time) => `Recogida: ${day}, ${time}`,
  today: "hoy",
  about: (time) => `sobre las ${time}`,
  directions: "Cómo llegar",
  call: "Llamar",
  progress: "Seguimiento",
  steps: { paid: "Pagado", made: "En preparación", ready: "Listo", done: "Recogido" },
  order: "Tu pedido",
  total: "Total pagado",
  tip: (amount) => `incluye ${amount} de propina`,
  pay: "Ir a la página de pago",
  refresh: "Actualizar",
  silent: ["Ahora mismo no podemos comprobarlo", "Tu pedido no se ve afectado. Esta página lo intenta de nuevo sola."],
  left: ["Ya no podemos seguir este pedido", "Si has pagado, la tienda tiene tu pedido. Di tu nombre y tu código en el mostrador."],
  gone: ["Esta página ya no está disponible", "La página de un pedido termina un día después de la recogida. El recibo de Square sigue siendo tuyo."],
};

const ja: Words = {
  states: {
    held: () => ["お支払いを確認しています", "Squareでのお支払いがまだ確認できていません。お支払い直後の場合は、数秒お待ちください。"],
    confirmed: (shop) => ["ご注文を承りました", `お支払い済みです。${shop}が受け取り時間に合わせてご用意します。`],
    accepted: () => ["ただいまご用意しています", "準備ができましたら、このページでお知らせします。"],
    ready: () => ["ご用意ができました", "カウンターでお名前と注文番号をお伝えください。"],
    completed: () => ["お受け取り済みです", "ありがとうございました。"],
    declined: (shop) => ["ご注文をお受けできませんでした", `ご返金については、${shop}にお電話ください。`],
    cancelled: () => ["ご注文はキャンセルされました", "お支払いについては、お店にお電話ください。"],
    released: () => ["お支払いが完了しませんでした", "料金は発生していません。もう一度ご注文される場合は、チャットで新しい金額をお尋ねください。"],
  },
  code: "注文番号",
  pickup: (day, time) => `受け取り ${day} ${time}`,
  today: "本日",
  about: (time) => `${time}ごろ`,
  directions: "経路",
  call: "電話",
  progress: "状況",
  steps: { paid: "お支払い", made: "準備中", ready: "準備完了", done: "お受け取り" },
  order: "ご注文内容",
  total: "お支払い合計",
  tip: (amount) => `チップ${amount}を含む`,
  pay: "お支払いページへ",
  refresh: "更新",
  silent: ["ただいま確認できません", "ご注文に影響はありません。このページは自動でもう一度確認します。"],
  left: ["このご注文の状況は確認できなくなりました", "お支払い済みの場合、ご注文はお店に届いています。カウンターでお名前と注文番号をお伝えください。"],
  gone: ["このページは表示できなくなりました", "ご注文のページは、受け取りの翌日に終了します。Squareのレシートはそのままお使いいただけます。"],
};

const LANGUAGES = { en, fr, es, ja };
export type Language = keyof typeof LANGUAGES;

/** The first language the browser asks for that this page speaks, else English. */
export function speak(accepts: string | null): { language: Language; words: Words } {
  const wanted = (accepts ?? "").split(",").map((l) => /^\s*([a-z]+)/i.exec(l)?.[1].toLowerCase() ?? "");
  const language = wanted.find((l): l is Language => Object.hasOwn(LANGUAGES, l)) ?? "en";
  return { language, words: LANGUAGES[language] };
}
