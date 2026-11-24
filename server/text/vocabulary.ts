/* Words used in mail, grouped by language rather than by feature. Each pattern carries its own boundaries and captures
 * the value where there is one. They are fallbacks for prose: schema.org, time attributes, airport codes and quote
 * markup take precedence.
 */
export const VOCABULARY: Record<string, Record<string, RegExp>> = {
  en: {
    // A sender's name saying someone else sends it, or naming its partner after itself (removed with what follows).
    onBehalf: /(?<!\p{L})on behalf of(?!\p{L})/iu,
    partner: /\s+in partnership with(?!\p{L}).*$/iu,
    code:/\b(?:verification|verify|security|login|log-in|sign-in|signin|sign in|confirmation|access|one[- ]time|single-use|authentication|auth|2fa|two-factor|2-step|mfa|activation|recovery|reset|your)\s+code\b|\byour\s[^\n.]{0,30}?\bcode\b|\b(?:use|enter)\s+(?:this|the following|the)\s+(?:[\w-]+\s+){0,2}code\b|\b(?:the\s+)?code\s+(?:below|is)\b|\b(?:passcode|pass code|one-time password|one-time pin)\b/iu,
    notCode: /\b(?:order|invoice|phone|customer|zip)\s*:?\s*$/iu,
    otherCode:
      /\b(?:postal|post|zip|company|registration|authori[sz]ation|booking|discount|promo|coupon|voucher|gift|referral|tax|qr)(?:\s+|-)?(?:code|pin)\b/iu,
    attachment:
      /(?<![\p{L}\p{N}])(?:attach(?:ed|es|ing|ments?)?|enclos(?:ed|ing|ures?)|attached file)(?![\p{L}\p{N}])/iu,
    checkIn: /^check[- ]?in\b(?: date)?\s*:?\s*/iu,
    checkOut: /^check[- ]?out\b(?: date)?\s*:?\s*/iu,
    address: /^(?:address|location)\b\s*:?\s*/iu,
    phone: /^(?:phone|telephone|call)\b\s*:?\s*/iu,
    reference:
      /^(?:(?:confirmation(?: number| no\.?| code)?|booking (?:number|reference|code|no\.?)|reservation number|reference number|order (?:number|no\.?))(?!\p{L})\s*#?|order\s*#)\s*:?\s*/iu,
    // The hotel's own number for a booking made through an agency, beside the agency's `reference`.
    hotelReference: /^(?:updated )?hotel confirmation number\s*:?\s*/iu,
    // Labels for a flight's booking code (PNR), in addition to the `reference` words.
    airlineReference: /^(?:airline (?:reference|confirmation|booking reference)|record locator|reservation code|booking ref\.?)(?!\p{L})\s*:?\s*/iu,
    bookedAt: /\b(?:confirmed|booking|reservation|stay) at ((?:(?! (?:is|has been) ).)+?)(?: (?:is|has been) confirmed)?[.!]?$/iu,
    hotelNumberFor: /\bconfirmation number for your booking at (.+?) has been provided\b/iu,
    cancelledFor: /\b(?:booking|reservation|stay) cancell?ed (?:for|at) (.+?)[.!]?$/iu,
    confirmed: /\bconfirmed: (.+?)[.!]?$/iu,
    hostel: /\bconfirmed booking from \S+ [-–] (.+?)(?:, [^,]+)?$/iu,
    expects: /^(?:the property )?(.+?) is expecting you\b/iu,
    issued: /\b(?:valid|purchase|issued|issue date|booked on)\b/iu,
    otherTime: /boarding|gate|closes|until|latest|check-?in|drop/iu,
    timeSpan: /\b(?:from|until|till|by|before|after|to)\b/iu,
    departure: /^(?:departure|depart|departs|departing)\b/iu,
    arrival: /^(?:arrival|arrive|arrives|arriving)\b/iu,
    forward: /forwarded (?:message|conversation)|begin forwarded message/iu,
    forwardSubject: /^\s*fwd?\s*:/iu,
    original: /Original Message|-{3} ?Original ?-{3}/iu,
    reply: /^On .{4,300}wrote:\s*$/imu,
    // The verb of a reply's attribution line, and what joins it to the time, so the writer's name is what remains.
    wrote: /(?<!\p{L})wrote(?!\p{L})/iu,
    from: /^(?:From):\s*.+$/imu,
    cc: /^Cc:\s*.+$/imu,
    sent: /^(?:Sent|Date):\s*.+$/imu,
    subject: /^Subject:\s*.+$/imu,
    stay: /^Stay at (.+)$/iu,
    flightTo: /^Flight to (.+?) \(/iu,
    // Headings a change gives the trip as it was and as it is now.
    previousTrip: /^(?:your )?(?:previous|original|old|former) (?:itinerary|flights?|trip|flight details)$/iu,
    newTrip: /^(?:your )?(?:new|updated|revised) (?:itinerary|flights?|trip|flight details)$/iu,
    trainTo: /^Train to (.+)$/iu,
    busTo: /^Bus to (.+)$/iu,
    reservationAt: /^Reservation at (.+)$/iu,
    appointmentWith: /^Appointment with (.+)$/iu,
    trainDeparts: /(?<!\p{L})(?:dep\.?|departs?|departure|departing)(?!\p{L})/iu,
    trainArrives: /(?<!\p{L})(?:arr\.?|arrives?|arrival|arriving)(?!\p{L})/iu,
    // A train by its label, whatever kind it is: "Train number: G907".
    trainNumber: /(?<!\p{L})train (?:number|no\.?)\s*:?\s*([A-Z]{1,4} ?\d{1,5})(?![\p{L}\p{N}])/iu,
    platform: /(?<!\p{L})(?:platform|track|plat\.)\s*:?\s*(\d{1,2}[a-z]?)(?![\p{L}\p{N}])/iu,
    coach: /(?<!\p{L})(?:coach|car|carriage)\s*:?\s*(\d{1,3})(?!\p{N})/iu,
    seat: /(?<!\p{L})seats?\s*:?\s*(\d{1,3}[A-Z]?)(?![\p{L}\p{N}])/iu,
    bookedTable:
      /\b(?:reservation|table)(?: (?:is )?confirmed)? at (.+?)(?: (?:is|has been) confirmed| on .+| for .+)?[.!]?$/iu,
    partyOf: /\b(?:party of|table for) (\d{1,2})\b|\b(\d{1,2}) (?:people|guests|persons|diners|adults)\b/iu,
    bookedTickets: /\b(?:e-?)?tickets? (?:for|to) (.+?)[.!]?$/iu,
    seated: /\b(?:section|sec\.?|block)\s*([\w-]+),?\s*(?:row|rw\.?)\s*([\w-]+),?\s*seats?\s*(\d+(?:\s*(?:[,–-]|and)\s*\d+)*)/iu,
    venue: /^(?:venue|stadium|arena)\b\s*:?\s*/iu,
    bookedAppointment:
      /\bappointment (?:with|at) (.+?)(?: (?:is|has been) (?:confirmed|booked|scheduled)| on .+| is .+| for .+)?[.!]?$/iu,
    cancelled: /\b(?:cancel(?:l?ed|lation)|cancel confirmation|called off)\b/iu,
    waitlisted: /\bwait ?list(?:ed)?\b/iu,
    // A flight number without the airline's code, as an airline writes its own: "Flight Nr. 238", "Departing Flight 238";
    // not "Flight 1 of 2".
    flightNumber: /(?<!\p{L})flight(?: (?:nr|no|number)\.?)?\s*:?\s*(\d{2,4})(?![\p{L}\p{N}])/iu,
  },
  de: {
    onBehalf: /(?<!\p{L})im auftrag von(?!\p{L})/iu,
    partner: /\s+in (?:partnerschaft|zusammenarbeit|kooperation) mit(?!\p{L}).*$/iu,
    code:/(?:bestätigungs|sicherheits|verifizierungs|verifikations|anmelde|einmal|login|zugangs|aktivierungs|prüf|authentifizierungs|bestätigung|freigabe)-?code\b|\b(?:ihr|dein|deinen|ihren|den|der)\s+code\b|\bcode\s*(?:lautet|ist)\b|\beinmal-?passwort\b/iu,
    notCode: /\b(?:rechnung|bestellung|telefon|kundennummer|plz)\s*:?\s*$/iu,
    otherCode: /(?:rabatt|gutschein|buchungs|aktions|empfehlungs|post|steuer|qr)-?code\b/iu,
    attachment:
      /(?<![\p{L}\p{N}])(?:anbei|anh[äa]ng(?:e|en|s)?|angeh[äa]ngt(?:e|en)?|beigef[üu]gt(?:e|en)?|beiliegend(?:e|en)?|(?:in der|als|siehe|laut) anlagen?|anlagen?:)(?![\p{L}\p{N}])/iu,
    checkIn: /^anreise\b\s*:?\s*/iu,
    checkOut: /^abreise\b\s*:?\s*/iu,
    address: /^(?:adresse|anschrift|lage)\b\s*:?\s*/iu,
    phone: /^(?:telefon|anrufen)(?!\p{L})\s*:?\s*/iu,
    reference:
      /^(?:buchungsnummer|buchungsnr\.?|buchungscode|bestätigungsnummer|reservierungsnummer|auftragsnummer|bestellnummer)(?!\p{L})\s*:?\s*/iu,
    airlineReference: /^(?:bestätigung der fluglinie|bestätigungscode(?: von [^:]{1,40})?|airline-referenz)(?!\p{L})\s*:?\s*/iu,
    hotelReference: /^(?:aktualisierte )?bestätigungsnummer des hotels\s*:?\s*/iu,
    bookedAt: /\b(?:Buchung|Aufenthalt) (?:im|in der|in|bei) (.+?) (?:wurde|ist) bestätigt/iu,
    hotelNumberFor: /\bBestätigungsnummer für deine Buchung (?:im|in der|in|bei) (.+?) wurde bereitgestellt/iu,
    confirmed: /\bbestätigt: (.+?)[.!]?$/iu,
    expects: /^(?:die unterkunft )?(.+?) erwartet (?:Sie|dich)\b/iu,
    issued: /gültig|ausgestellt|gekauft|gebucht am/iu,
    otherTime: /einsteigen|boarding|gate|schlie|bis |abgabe/iu,
    timeSpan: /\b(?:ab|bis|vor|nach)\b/iu,
    departure: /^(?:abflug|abreise)\b/iu,
    arrival: /^ankunft\b/iu,
    forward: /weitergeleitete (?:nachricht|konversation)|anfang der weitergeleiteten nachricht/iu,
    forwardSubject: /^\s*wg\s*:/iu,
    replySubject: /^\s*(?:aw|antw|antwort)\s*:/iu,
    original: /Ursprüngliche Nachricht|Originalnachricht/iu,
    reply: /^Am .{4,300}schrieb .{1,200}:\s*$/imu,
    wrote: /(?<!\p{L})(?:Uhr\s+)?schrieb(?!\p{L})/iu,
    from: /^Von:\s*.+$/imu,
    cc: /^(?:Cc|Kopie):\s*.+$/imu,
    sent: /^(?:Gesendet|Datum):\s*.+$/imu,
    subject: /^Betreff:\s*.+$/imu,
    stay: /^Aufenthalt (?:im|in|bei) (.+)$/iu,
    flightTo: /^Flug nach (.+?) \(/iu,
    previousTrip: /^(?:ihr |dein )?(?:ursprünglich|bisherig|alt)(?:er|e|es)? (?:flug|flüge|reiseplan|reiseverlauf)$/iu,
    newTrip: /^(?:ihr |dein )?neu(?:er|e|es)? (?:flug|flüge|reiseplan|reiseverlauf)$/iu,
    trainTo: /^Zug nach (.+)$/iu,
    busTo: /^Bus nach (.+)$/iu,
    reservationAt: /^Reservierung (?:im|in der|in|bei) (.+)$/iu,
    appointmentWith: /^Termin (?:bei|mit) (.+)$/iu,
    trainDeparts: /(?<!\p{L})(?:ab|abfahrt|abf\.)(?!\p{L})/iu,
    trainArrives: /(?<!\p{L})(?:an|ankunft|ank\.)(?!\p{L})/iu,
    platform: /(?<!\p{L})(?:gleis|gl\.|bahnsteig|bstg\.)\s*:?\s*(\d{1,2}[a-z]?)(?![\p{L}\p{N}])/iu,
    coach: /(?<!\p{L})(?:wagen|wg\.)\s*:?\s*(\d{1,3})(?!\p{N})/iu,
    seat: /(?<!\p{L})(?:sitzplatz|platz|plätze|pl\.)\s*:?\s*(\d{1,3}[A-Z]?)(?![\p{L}\p{N}])/iu,
    bookedTable:
      /\b(?:Reservierung|Tischreservierung)(?: für \d{1,2} (?:Personen|Gäste))? (?:im|in der|in|bei) (.+?)(?: (?:ist|wurde) bestätigt| am .+| für .+)?[.!]?$/iu,
    partyOf: /\b(\d{1,2}) (?:Personen|Person|Gäste|Pers\.)|\bTisch für (\d{1,2})\b/iu,
    bookedTickets: /\b(?:E-)?Tickets? für (.+?)[.!]?$/iu,
    seated: /\b(?:block|bereich)\s*([\w-]+),?\s*reihe\s*([\w-]+),?\s*(?:platz|plätze|sitz)\s*(\d+(?:\s*(?:[,–-]|und)\s*\d+)*)/iu,
    venue: /^(?:veranstaltungsort|spielstätte|ort)(?!\p{L})\s*:?\s*/iu,
    bookedAppointment:
      /\bTermin (?:bei|mit|im|in der) (.+?)(?: (?:ist|wurde) (?:bestätigt|gebucht|vereinbart)| am .+| für .+)?[.!]?$/iu,
    cancelled: /storniert|stornierung|abgesagt|annulliert/iu,
    waitlisted: /warteliste/iu,
    flightNumber: /(?<!\p{L})(?:flug ?nr\.?|flugnummer)\s*:?\s*(\d{1,4})(?![\p{L}\p{N}])/iu,
  },
  fr: {
    partner: /\s+en (?:partenariat|collaboration) avec(?!\p{L}).*$/iu,
    code:/\bcode (?:de |d[’'])?(?:vérification|validation|sécurité|connexion|confirmation|authentification|accès|activation|récupération)|\bcode à usage unique\b/iu,
    notCode: /\b(?:commande|facture|téléphone|client)\s*:?\s*$/iu,
    attachment: /\b(?:pièces? jointes?|ci[- ]joint(?:e|es|s)?|en annexe)\b/iu,
    checkIn: /^arrivée(?!\p{L})\s*:?\s*/iu,
    checkOut: /^départ(?!\p{L})\s*:?\s*/iu,
    address: /^(?:adresse|emplacement)(?!\p{L})\s*:?\s*/iu,
    phone: /^téléphone(?!\p{L})\s*:?\s*/iu,
    reference: /^numéro de (?:confirmation|réservation)(?!\p{L})\s*:?\s*/iu,
    bookedAt: /\bréservation (?:à|au|chez) (.+?) (?:est confirmée|a été confirmée)/iu,
    confirmed: /\bconfirmée?: (.+?)[.!]?$/iu,
    expects: /^(?:l[’']établissement )?(.+?) vous attend\b/iu,
    issued: /émission|émis|émise|achat|acheté|réservé le|valable|validité/iu,
    otherTime: /embarquement|porte|fermeture|ferme|jusqu[’']/iu,
    timeSpan: /à partir de|jusqu[’']à|\b(?:de|avant|après)\b|(?<!\p{L})à(?!\p{L})/iu,
    departure: /^départ(?!\p{L})/iu,
    arrival: /^arrivée(?!\p{L})/iu,
    forward: /message transféré|début du message réexpédié/iu,
    forwardSubject: /^\s*tr\s*:/iu,
    reply: /^Le .{4,300}(?:a écrit|écrivait)\s*:\s*$/imu,
    wrote: /(?<!\p{L})(?:a écrit|écrivait)(?!\p{L})/iu,
    from: /^De\s*:\s*.+$/imu,
    cc: /^(?:Cc|Copie à)\s*:\s*.+$/imu,
    sent: /^(?:Envoyé|Date)\s*:\s*.+$/imu,
    subject: /^(?:Objet|Sujet)\s*:\s*.+$/imu,
    stay: /^Séjour (?:à|au|chez) (.+)$/iu,
    flightTo: /^Vol pour (.+?) \(/iu,
    previousTrip: /^(?:votre )?(?:ancien|précédent|initial) (?:itinéraire|vol)$|^(?:votre )?(?:itinéraire|vol) (?:précédent|initial|d[’']origine)$/iu,
    newTrip: /^(?:votre )?nouvel? (?:itinéraire|vol)$/iu,
  },
  es: {
    partner: /\s+en (?:colaboración|asociación) con(?!\p{L}).*$/iu,
    code:/\bcódigo (?:de (?:verificación|seguridad|acceso|confirmación|autenticación)|de un solo uso)/iu,
    notCode: /\b(?:pedido|factura|teléfono|cliente)\s*:?\s*$/iu,
    attachment: /\b(?:adjunt(?:o|a|os|as|ar|ado|ada)|archivo adjunto|en anexo)\b/iu,
    checkIn: /^(?:llegada|entrada)\b\s*:?\s*/iu,
    checkOut: /^salida\b\s*:?\s*/iu,
    address: /^dirección(?!\p{L})\s*:?\s*/iu,
    phone: /^teléfono(?!\p{L})\s*:?\s*/iu,
    reference: /^número de (?:confirmación|reserva)(?!\p{L})\s*:?\s*/iu,
    bookedAt: /\breserva en (.+?) (?:está confirmada|se ha confirmado)/iu,
    expects: /^(?:la propiedad )?(.+?) le espera\b/iu,
    issued: /emisión|emitido|emitida|compra|comprado|válido|validez/iu,
    otherTime: /embarque|puerta|cierra|cierre|hasta/iu,
    timeSpan: /\b(?:desde|hasta|antes de|después de|de|a)\b/iu,
    departure: /^salida\b/iu,
    arrival: /^llegada\b/iu,
    forward: /mensaje reenviado|inicio del mensaje reenviado/iu,
    forwardSubject: /^\s*rv\s*:/iu,
    reply: /^El .{4,300}escribió\s*:\s*$/imu,
    wrote: /(?<!\p{L})escribió(?!\p{L})/iu,
    from: /^De\s*:\s*.+$/imu,
    sent: /^(?:Enviado|Fecha)\s*:\s*.+$/imu,
    subject: /^Asunto\s*:\s*.+$/imu,
    stay: /^Estancia en (.+)$/iu,
    flightTo: /^Vuelo a (.+?) \(/iu,
    previousTrip: /^(?:su )?(?:itinerario|vuelo) (?:anterior|original)$/iu,
    newTrip: /^(?:su )?nuevo (?:itinerario|vuelo)$/iu,
  },
  it: {
    partner: /\s+in (?:collaborazione|partnership) con(?!\p{L}).*$/iu,
    code:/\bcodice (?:di (?:verifica|sicurezza|accesso|conferma|autenticazione)|monouso)/iu,
    notCode: /\b(?:ordine|fattura|telefono|cliente)\s*:?\s*$/iu,
    attachment: /\b(?:allegat[oaie]|in allegato|acclus[oaie])\b/iu,
    checkIn: /^arrivo\b\s*:?\s*/iu,
    checkOut: /^partenza\b\s*:?\s*/iu,
    address: /^indirizzo\b\s*:?\s*/iu,
    phone: /^telefono\b\s*:?\s*/iu,
    reference: /^numero (?:di )?(?:conferma|prenotazione)\b\s*:?\s*/iu,
    bookedAt: /\bprenotazione (?:presso|a) (.+?) è confermata/iu,
    expects: /^(?:la struttura )?(.+?) ti aspetta\b/iu,
    issued: /emissione|emesso|acquisto|acquistato|validità|valido/iu,
    otherTime: /imbarco|chiusura|cancello|entro/iu,
    timeSpan: /\b(?:dalle|alle|da|a|fino alle|entro|dopo|prima delle)\b/iu,
    departure: /^partenza\b/iu,
    arrival: /^arrivo\b/iu,
    forward: /messaggio inoltrato|inizio messaggio inoltrato/iu,
    forwardSubject: /^\s*i\s*:/iu,
    replySubject: /^\s*r\s*:/iu,
    reply: /^Il .{4,300}ha scritto\s*:\s*$/imu,
    wrote: /(?<!\p{L})ha scritto(?!\p{L})/iu,
    from: /^Da\s*:\s*.+$/imu,
    sent: /^(?:Inviato|Data)\s*:\s*.+$/imu,
    subject: /^Oggetto\s*:\s*.+$/imu,
    stay: /^Soggiorno (?:a|presso) (.+)$/iu,
    flightTo: /^Volo per (.+?) \(/iu,
    previousTrip: /^(?:il tuo )?(?:itinerario|volo) (?:precedente|originale)$/iu,
    newTrip: /^(?:il tuo )?nuovo (?:itinerario|volo)$/iu,
    trainDeparts: /(?<!\p{L})(?:partenza|part\.)(?!\p{L})/iu,
    trainArrives: /(?<!\p{L})(?:arrivo|arr\.)(?!\p{L})/iu,
    platform: /(?<!\p{L})(?:binario|bin\.)\s*:?\s*(\d{1,2}[a-z]?)(?![\p{L}\p{N}])/iu,
    coach: /(?<!\p{L})(?:carrozza|carr\.)\s*:?\s*(\d{1,3})(?!\p{N})/iu,
    seat: /(?<!\p{L})(?:posto|posti)\s*:?\s*(\d{1,3}[A-Z]?)(?![\p{L}\p{N}])/iu,
    cancelled: /annullat[oa]|cancellat[oa]/iu,
  },
  pt: {
    partner: /\s+em (?:parceria|colaboração) com(?!\p{L}).*$/iu,
    code:/\bcódigo (?:de (?:verificação|segurança|acesso|confirmação|autenticação)|de uso único)/iu,
    notCode: /\b(?:pedido|fatura|telefone|cliente)\s*:?\s*$/iu,
    attachment: /\b(?:anex[oa]s?|em anexo|arquivo anexo)\b/iu,
    checkIn: /^(?:entrada|chegada)\b\s*:?\s*/iu,
    checkOut: /^saída(?!\p{L})\s*:?\s*/iu,
    address: /^(?:endereço|localização)(?!\p{L})\s*:?\s*/iu,
    phone: /^telefone\b\s*:?\s*/iu,
    reference: /^número (?:de |da )?(?:confirmação|reserva)(?!\p{L})\s*:?\s*/iu,
    bookedAt: /\breserva (?:no|na|em) (.+?) (?:está confirmada|foi confirmada)/iu,
    expects: /^(?:a propriedade )?(.+?) (?:espera por si|espera por você|aguarda)/iu,
    issued: /emissão|emitido|emitida|compra|comprado|validade|válido/iu,
    otherTime: /embarque|portão|fecho|fecha|até/iu,
    timeSpan: /a partir de|até|\b(?:das|de|antes de|depois de)\b|(?<!\p{L})às(?!\p{L})/iu,
    departure: /^partida\b/iu,
    arrival: /^chegada\b/iu,
    forward: /mensagem encaminhada|mensagem reencaminhada/iu,
    forwardSubject: /^\s*enc\s*:/iu,
    reply: /^Em .{4,300}escreveu\s*:\s*$/imu,
    wrote: /(?<!\p{L})escreveu(?!\p{L})/iu,
    from: /^De\s*:\s*.+$/imu,
    sent: /^(?:Enviado|Data)\s*:\s*.+$/imu,
    subject: /^Assunto\s*:\s*.+$/imu,
    stay: /^Estadia (?:em|no|na) (.+)$/iu,
    flightTo: /^Voo para (.+?) \(/iu,
  },
  nl: {
    partner: /\s+in (?:samenwerking|partnerschap) met(?!\p{L}).*$/iu,
    code:/\b(?:verificatie|bevestigings|beveiligings|inlog|toegangs)code\b|\beenmalig wachtwoord\b/iu,
    notCode: /\b(?:bestelling|factuur|telefoon|klant)\s*:?\s*$/iu,
    attachment: /\b(?:bijlage[n]?|bijgevoegd[e]?)\b/iu,
    checkIn: /^(?:aankomst|inchecken)\b\s*:?\s*/iu,
    checkOut: /^(?:vertrek|uitchecken)\b\s*:?\s*/iu,
    address: /^adres\b\s*:?\s*/iu,
    phone: /^telefoon\b\s*:?\s*/iu,
    reference: /^(?:bevestigingsnummer|boekingsnummer|reserveringsnummer)\b\s*:?\s*/iu,
    bookedAt: /\bboeking bij (.+?) is bevestigd/iu,
    expects: /^(.+?) verwacht je\b/iu,
    issued: /uitgegeven|uitgifte|gekocht|aankoop|geldig/iu,
    otherTime: /instappen|sluit|uiterlijk|bagageafgifte/iu,
    timeSpan: /\b(?:vanaf|tot|voor|na|van)\b/iu,
    departure: /^vertrek\b/iu,
    arrival: /^aankomst\b/iu,
    forward: /doorgestuurd bericht|begin doorgestuurd bericht/iu,
    forwardSubject: /^\s*doorst\s*:/iu,
    replySubject: /^\s*antw\s*:/iu,
    reply: /^Op .{4,300}schreef .{1,200}:\s*$/imu,
    wrote: /(?<!\p{L})schreef(?!\p{L})/iu,
    from: /^Van\s*:\s*.+$/imu,
    sent: /^(?:Verzonden|Datum)\s*:\s*.+$/imu,
    subject: /^Onderwerp\s*:\s*.+$/imu,
    stay: /^Verblijf (?:bij|in) (.+)$/iu,
    flightTo: /^Vlucht naar (.+?) \(/iu,
  },
  ja: {
    code: /認証コード|確認コード|セキュリティコード|ワンタイムパスワード|ログインコード/u,
    notCode: /(?:注文番号|請求書|電話番号)\s*[:：]?\s*$/u,
    attachment: /添付(?:ファイル|しました|いたします|します|の)/u,
    checkIn: /^チェックイン\s*[:：]?\s*/u,
    checkOut: /^チェックアウト\s*[:：]?\s*/u,
    address: /^住所\s*[:：]?\s*/u,
    phone: /^電話(?:番号)?\s*[:：]?\s*/u,
    reference: /^(?:予約番号|確認番号)\s*[:：]?\s*/u,
    issued: /発行|発券|購入|有効/u,
    otherTime: /搭乗|ゲート|締切|手荷物/u,
    timeSpan: /から|まで|以降|以前/u,
    departure: /^出発/u,
    arrival: /^到着/u,
    forward: /転送(?:メッセージ|されたメッセージ)/u,
    forwardSubject: /^\s*転送\s*[:：]/u,
    reply: /^.{4,300}(?:書きました|のメール)\s*[:：]\s*$/mu,
    wrote: /(?:は)?(?:書きました|のメール)/u,
    from: /^差出人\s*[:：]\s*.+$/mu,
    sent: /^(?:送信日時|日時)\s*[:：]\s*.+$/mu,
    subject: /^件名\s*[:：]\s*.+$/mu,
    stay: /^(.+?)での宿泊$/u,
    flightTo: /^(.+?)行きのフライト\s*\(/u,
  },
  zh: {
    code: /验证码|驗證碼|确认码|確認碼|安全代码|安全碼|一次性密码|一次性密碼/u,
    notCode: /(?:订单号|訂單號|发票|發票|电话|電話)\s*[:：]?\s*$/u,
    attachment: /附件|已附上|随附|隨附/u,
    checkIn: /^(?:入住|办理入住|辦理入住)(?:日期|时间|時間)?\s*[:：]?\s*/u,
    checkOut: /^(?:退房|离店|離店)(?:日期|时间|時間)?\s*[:：]?\s*/u,
    address: /^地址\s*[:：]?\s*/u,
    phone: /^(?:电话|電話)\s*[:：]?\s*/u,
    reference: /^(?:预订编号|預訂編號|确认号|確認號)\s*[:：]?\s*/u,
    issued: /出票|签发|簽發|购买|購買|有效/u,
    otherTime: /登机|登機|登机口|登機口|截止/u,
    timeSpan: /之前|之后|之後|从|從|至|到|前|后|後|起/u,
    departure: /^(?:出发|出發|起飞|起飛)/u,
    arrival: /^(?:到达|到達|抵达|抵達)/u,
    forward: /转发邮件|轉寄郵件|转发的邮件|轉寄的郵件/u,
    forwardSubject: /^\s*(?:转发|轉寄)\s*[:：]/u,
    reply: /^.{4,300}(?:写道|寫道)\s*[:：]\s*$/mu,
    wrote: /写道|寫道/u,
    original: /原始邮件|原始郵件/u,
    from: /^(?:发件人|寄件者)\s*[:：]\s*.+$/mu,
    sent: /^(?:发送时间|寄件日期|日期)\s*[:：]\s*.+$/mu,
    subject: /^(?:主题|主旨)\s*[:：]\s*.+$/mu,
  },
  ko: {
    code: /인증\s*(?:코드|번호)|확인\s*코드|보안\s*코드|일회용\s*비밀번호/u,
    attachment: /첨부(?:파일|\s*파일|했습니다|합니다)/u,
    checkIn: /^체크인\s*[:：]?\s*/u,
    checkOut: /^체크아웃\s*[:：]?\s*/u,
    address: /^주소\s*[:：]?\s*/u,
    phone: /^전화(?:번호)?\s*[:：]?\s*/u,
    reference: /^예약\s*번호\s*[:：]?\s*/u,
    issued: /발행|발권|구매|유효/u,
    otherTime: /탑승|게이트|마감/u,
    timeSpan: /부터|까지|이후|이전/u,
    departure: /^출발/u,
    arrival: /^도착/u,
    forward: /전달된 메시지|전달한 메시지/u,
    forwardSubject: /^\s*전달\s*[:：]/u,
    from: /^보낸\s*사람\s*[:：]\s*.+$/mu,
    sent: /^(?:보낸 날짜|날짜)\s*[:：]\s*.+$/mu,
    subject: /^제목\s*[:：]\s*.+$/mu,
  },
  pl: {
    code: /\bkod (?:weryfikacyjny|potwierdzający|bezpieczeństwa|logowania|jednorazowy)/iu,
    attachment: /\bzałącznik(?:u|i|a|iem)?\b|w załączeniu/iu,
    checkIn: /^zameldowanie(?!\p{L})\s*:?\s*/iu,
    checkOut: /^wymeldowanie(?!\p{L})\s*:?\s*/iu,
    address: /^adres\b\s*:?\s*/iu,
    phone: /^telefon\b\s*:?\s*/iu,
    reference: /^numer (?:rezerwacji|potwierdzenia)\b\s*:?\s*/iu,
    issued: /wystawienia|wystawiono|zakupu|zakupiono|ważność/iu,
    otherTime: /wejście na pokład|bramka|zamknięcie|odprawa/iu,
    timeSpan: /\b(?:od|do|przed|po)\b/iu,
    departure: /^wylot\b/iu,
    arrival: /^przylot\b/iu,
    forward: /wiadomość przekazana|przekazana wiadomość/iu,
    forwardSubject: /^\s*pd\s*:/iu,
    replySubject: /^\s*odp\s*:/iu,
    reply: /^.{4,300}napisał(?:a)?\s*:\s*$/imu,
    wrote: /(?<!\p{L})napisał(?:a)?(?!\p{L})/iu,
    from: /^Od\s*:\s*.+$/imu,
    sent: /^(?:Wysłano|Data)\s*:\s*.+$/imu,
    subject: /^Temat\s*:\s*.+$/imu,
    stay: /^Pobyt w (.+)$/iu,
  },
  ru: {
    code: /код\s+(?:подтверждения|проверки|безопасности|доступа)|одноразовый\s+пароль/iu,
    attachment: /во вложении|прикрепл[её]н|вложенн[ыо]/iu,
    checkIn: /^заезд\s*:?\s*/iu,
    checkOut: /^выезд\s*:?\s*/iu,
    address: /^адрес\s*:?\s*/iu,
    phone: /^телефон\s*:?\s*/iu,
    reference: /^номер\s+(?:бронирования|подтверждения)\s*:?\s*/iu,
    issued: /выдан|выдачи|покупки|приобретен|действителен/iu,
    otherTime: /посадка|выход|закрытие|регистрация/iu,
    timeSpan: /(?<!\p{L})(?:с|до|после)(?!\p{L})/iu,
    departure: /^вылет/iu,
    arrival: /^(?:прилет|прилёт|прибытие)/iu,
    forward: /пересланное сообщение|начало пересылаемого сообщения/iu,
    forwardSubject: /^\s*пер\s*:/iu,
    reply: /^.{4,300}написал(?:а)?\s*:\s*$/imu,
    wrote: /(?<!\p{L})написал(?:а)?(?!\p{L})/iu,
    from: /^От\s*:\s*.+$/imu,
    sent: /^(?:Отправлено|Дата)\s*:\s*.+$/imu,
    subject: /^Тема\s*:\s*.+$/imu,
    stay: /^Проживание в (.+)$/iu,
  },
}

// Standard abbreviations and labels used unchanged across many languages.
export const SHARED: Record<string, RegExp> = {
  onBehalf: /(?<!\p{L})via(?!\p{L})/iu,
  code: /\b(?:otp|totp|pin|tan|mtan)\b|\bcode\s*[:：]/iu,
  // A code listed after a number belongs to that number, e.g. a meeting's passcode after its ID ("Meeting ID: 665 6355 2181
  // Passcode: 102488") or a booking's PIN after its confirmation number.
  notCode: /\b(?:no\.?|nr\.?|tel\.?|fax|ticket)\s*:?\s*$|\d[\s)–-]+(?:pass-?code|code|pin(?:[ -]?code)?)\s*:?\s*$/iu,
  // A meeting passcode, as Zoom and Webex invitations list it below the meeting link and ID.
  otherCode: /(?<=\b(?:meeting|zoom|webex)\b[^]{0,400})\b(?:pass-?code|kenncode)\b/iu,
  checkIn: VOCABULARY.en.checkIn,
  checkOut: VOCABULARY.en.checkOut,
  phone: /^tel\.?(?!\p{L})\s*:?\s*/iu,
  reference: /^(?:pnr|codice pnr)(?!\p{L})\s*:?\s*/iu,
  issued: /\bNV[AB]\b/u,
  // Re in every language, SV in the Nordic ones and VS in Finnish, which have no vocabulary of their own.
  replySubject: /^\s*(?:re|sv|vs)\s*(?:\[\d+\])?\s*[:：]/iu,
}

/** The words of a typed time, as a quick line reads it: alternatives in lower case, whole words, as regex sources. */
export type TimeWords = {
  /** Before a count ahead: "in 2 hours". */
  in: string
  one: string
  half: string
  minute: string
  hour: string
  day: string
  week: string
  month: string
  year: string
  /** Counts from two up, written out: "two", "zwei". */
  numbers: Record<string, number>
  today: string
  tomorrow: string
  dayAfterTomorrow?: string
  yesterday: string
  dayBeforeYesterday?: string
  /** Before a unit, the one before this: "last week". */
  last: string
  /** Before a unit, the one after this: "next week". */
  next: string
  /** Alone, from now on; before a unit, the next: "upcoming". */
  coming: string
  /** Before a unit or part of the day, the one now: "this week". */
  this: string
  nextWeek: string
  weekend: string
  nextMonth: string
  /** Before a weekday: "next friday", "am Freitag". */
  beforeWeekday: string
  /** Before an hour: "at 9", "um 9". */
  beforeHour: string
  am?: string
  pm?: string
  /** After a 24-hour clock's hour: "15 Uhr". */
  oclock?: string
  /** After a day in a date: "3rd", "3. November". */
  ordinal: string
  /** The hour each part of the day starts at; "tonight" is also today. */
  parts: Record<string, number>
  beforePart: string
  tonight?: string
  /** Words that may stand around a time without being part of it, as "on" in "on friday". */
  filler: string
  /** Before a length: "for 2 hours". */
  for: string
  allDay: string
  /** Before the first of a range: "from 10 to 11". */
  from: string
  /** Between the first and last of a range: "mon to wed", "10:00 until 12:00". */
  through: string
  /** Words that join a time to the rest of a line, left out with it: "at" in "lunch at 12". */
  joins: string
  /** Before an event's place: "at Café Rosa". */
  place: string
  every: string
  other: string
  daily: string
  weekly: string
  monthly: string
  yearly: string
  /** Abbreviations that Intl doesn't write, by their number (0 is Sunday or January). */
  weekdays?: Record<string, number>
  months?: Record<string, number>
}

export const TIME_WORDS: Record<'en' | 'de', TimeWords> = {
  en: {
    in: 'in',
    one: 'an?|one',
    half: 'half an?',
    minute: 'm|min|mins?|minutes?',
    hour: 'h|hrs?|hours?',
    day: 'd|days?',
    week: 'w|wks?|weeks?',
    month: 'months?',
    year: 'y|yrs?|years?',
    numbers: { two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10, eleven: 11, twelve: 12 },
    today: 'today',
    tomorrow: 'tomorrow|tmrw?',
    yesterday: 'yesterday',
    last: 'last|previous',
    next: 'next',
    coming: 'coming|upcoming',
    this: 'this|current',
    nextWeek: 'next week',
    weekend: '(?:this )?weekend',
    nextMonth: 'next month',
    beforeWeekday: 'next|on',
    beforeHour: 'at',
    am: 'am',
    pm: 'pm',
    ordinal: 'st|nd|rd|th',
    parts: { morning: 8, noon: 12, afternoon: 13, evening: 18, tonight: 20, night: 20 },
    beforePart: 'in the|this',
    tonight: 'tonight',
    filler: 'at|on|in',
    for: 'for',
    allDay: 'all[ -]day',
    from: 'from',
    through: 'to|until|till|through|thru',
    joins: 'at|on|in|by|due|until|till',
    place: 'at',
    every: 'every',
    other: 'other',
    daily: 'daily',
    weekly: 'weekly',
    monthly: 'monthly',
    yearly: 'yearly|annually',
    weekdays: { tues: 2, weds: 3, thur: 4, thurs: 4 },
    months: { sept: 8 },
  },
  de: {
    in: 'in',
    one: 'eine[mnr]?|ein',
    half: '(?:eine )?halbe',
    minute: 'm|min|minuten?',
    hour: 'h|std|stunden?',
    day: 'd|tage?n?|tages',
    week: 'w|wochen?',
    month: 'monate?n?|monats',
    year: 'jahre?n?|jahres',
    numbers: { zwei: 2, drei: 3, vier: 4, fünf: 5, sechs: 6, sieben: 7, acht: 8, neun: 9, zehn: 10, elf: 11, zwölf: 12 },
    today: 'heute',
    tomorrow: 'morgen',
    dayAfterTomorrow: 'übermorgen',
    yesterday: 'gestern',
    dayBeforeYesterday: 'vorgestern',
    last: 'letzte[mnrs]?|vergangene[mnrs]?|vorige[mnrs]?',
    next: 'nächste[mnrs]?',
    coming: 'kommende[mnrs]?|bevorstehende[mnrs]?|anstehende[mnrs]?',
    this: 'diese[mnrs]?',
    nextWeek: '(?:nächste|kommende) woche',
    weekend: '(?:am |dieses |(?:am )?kommenden )?wochenende',
    nextMonth: '(?:nächsten|nächster|kommenden) monat',
    beforeWeekday: 'nächste[nr]?|kommenden|am',
    beforeHour: 'um',
    oclock: 'uhr',
    ordinal: '\\.',
    parts: { morgens: 8, früh: 8, vormittag: 10, vormittags: 10, mittag: 12, mittags: 12, nachmittag: 13, nachmittags: 13, abend: 18, abends: 18, nacht: 20 },
    beforePart: 'am',
    filler: 'um|am|in',
    for: 'für',
    allDay: 'ganztägig|den ganzen tag',
    from: 'von',
    through: 'bis',
    joins: 'um|am|in|bis',
    place: 'bei',
    every: 'jede[nsr]?|alle',
    other: 'zweite[nr]?',
    daily: 'täglich',
    weekly: 'wöchentlich',
    monthly: 'monatlich',
    yearly: 'jährlich',
    months: { mrz: 2 },
  },
}
