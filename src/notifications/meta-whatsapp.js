function buildTemplateComponents(message) {
  return [
    {
      type: "body",
      parameters: [
        {
          type: "text",
          text: message.slice(0, 1024)
        }
      ]
    }
  ];
}

export async function sendMetaWhatsAppAlert(config, message, recipients) {
  const { apiBase, phoneNumberId, accessToken, templateName, templateLanguage } = config.alerts.meta;

  if (!phoneNumberId || !accessToken) {
    throw new Error("Meta WhatsApp credentials are missing. Set META_WA_PHONE_NUMBER_ID and META_WA_ACCESS_TOKEN.");
  }

  const url = `${apiBase}/${phoneNumberId}/messages`;
  const requests = recipients.map(async (to) => {
    const payload = templateName
      ? {
          messaging_product: "whatsapp",
          to,
          type: "template",
          template: {
            name: templateName,
            language: { code: templateLanguage },
            components: buildTemplateComponents(message)
          }
        }
      : {
          messaging_product: "whatsapp",
          to,
          type: "text",
          text: {
            preview_url: false,
            body: message
          }
        };

    const response = await fetch(url, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${accessToken}`,
        "Content-Type": "application/json"
      },
      body: JSON.stringify(payload)
    });

    const responseBody = await response.text();
    if (!response.ok) {
      throw new Error(`Meta WhatsApp send failed for ${to}: ${response.status} ${responseBody}`);
    }

    return {
      to,
      response: responseBody
    };
  });

  return Promise.all(requests);
}
