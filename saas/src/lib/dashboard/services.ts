export const choices = {
  calendar: { calendly_30: "Calendly · 30 min", calendly_60: "Calendly · 60 min" },
  intake: { quote_form: "Formulaire de demande de devis" },
  reply: { email: "E-mail" },
};
export type Service = keyof typeof choices;
export type Setting = { service: Service; selection: string; revision: string };
