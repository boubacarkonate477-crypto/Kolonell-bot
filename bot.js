require('./server');
const { default: makeWASocket, useMultiFileAuthState, DisconnectReason } = require('@whiskeysockets/baileys');
const axios = require('axios');
const fs = require('fs');
const P = require('pino');

const BASE = "https://kolonell.com/r/KOL-BOUBACAR-D44";
const ADMIN = "221769603581";
const KOLONELL_WA = "+221 77 596 93 33";

const ALLOWED = ["marketplace","institutionnel","ecommerce","agence-voyage","startup","petrole","tissu","laboratoire","patisserie","ong","electromenager","electronique","agriculture","energie","supermarche","coworking","events","comptable","assurance","automobile","couturier","photographe","artisan","fitness","creche","pharmacie","garage","tourisme","transport","btp","cabinet-juridique","ecole","salon-beaute","immobilier","dentiste","restaurant","clinique","hotel","boutique-mode"];
const ALIAS = {"e-commerce":"ecommerce","voyage":"agence-voyage","carburant":"petrole","pagne":"tissu","labo":"laboratoire","boulangerie":"patisserie","association":"ong","ferme":"agriculture","solaire":"energie","evenementiel":"events","assureur":"assurance","auto":"automobile","voiture":"automobile","tailleur":"couturier","photo":"photographe","sport":"fitness","maternelle":"creche","mecanique":"garage","logistique":"transport","construction":"btp","avocat":"cabinet-juridique","beaute":"salon-beaute","coiffure":"salon-beaute","esthetique":"salon-beaute","dentaire":"dentiste","resto":"restaurant","fast-food":"restaurant","hopital":"clinique","medical":"clinique","hebergement":"hotel","mode":"boutique-mode","vetement":"boutique-mode"};

function norm(s){ return String(s||"").toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g,"").trim(); }
function resolveNiche(txt){
  const c = norm(txt);
  if (ALLOWED.includes(c)) return c;
  for (const n of ALLOWED){ if (c.includes(n)) return n; }
  for (const [a,t] of Object.entries(ALIAS)){ if (c.includes(norm(a))) return t; }
  return null;
}
function parseSecteurs(str){
  return String(str||"").split(/[,;\n]+/).map(s=>s.trim()).filter(Boolean);
}
function scoreFor(niche){
  if (["restaurant","clinique"].includes(niche)) return {score:78,tier:"CHAUD (75-100)"};
  if (["pharmacie","hotel","ecommerce","boutique-mode"].includes(niche)) return {score:65,tier:"TIEDE (50-74)"};
  return {score:45,tier:"FROID (<50)"};
}

// Petite base prospects en memoire + fichier
let prospects = [];
try { if (fs.existsSync("state.json")) prospects = JSON.parse(fs.readFileSync("state.json","utf8")); } catch(e){}
function save(){ try{ fs.writeFileSync("state.json", JSON.stringify(prospects,null,2)); }catch(e){} }

function searchSecteur(secteurTxt, zone){
  const niche = resolveNiche(secteurTxt);
  const label = secteurTxt.trim();
  const link = niche ? BASE + "?niche=" + niche : BASE;
  const z = zone || "Dakar";
  const s = scoreFor(niche);
  const pistes = [
    "Piste 1 - " + label + " a " + z + " (a verifier sur Google / terrain)",
    "Piste 2 - " + label + " a " + z + " (a verifier sur Google / terrain)",
    "Piste 3 - " + label + " a " + z + " (a verifier sur Google / terrain)"
  ];
  const item = { secteur: label, niche: niche || "libre", zone: z, score: s.score, tier: s.tier, link, at: new Date().toISOString() };
  prospects.push(item); save();
  return { item, pistes };
}

async function start(){
  const { state, saveCreds } = await useMultiFileAuthState('auth_kolonell');
  const sock = makeWASocket({ auth: state, logger: P({level:'silent'}), printQRInTerminal:false, browser:['Kolonell-Bot','Chrome','1.0'] });
  sock.ev.on('creds.update', saveCreds);
  sock.ev.on('connection.update', (u)=>{
    if (u.connection==='open') console.log('kolonell-bot pret pour 769603581 !');
    if (u.connection==='close'){ const r=u.lastDisconnect?.error?.output?.statusCode; if(r!==DisconnectReason.loggedOut) start(); }
  });
  sock.ev.on('messages.upsert', async (m)=>{
    const msg = m.messages[0];
    if (!msg.message) return;
    const from = msg.key.remoteJid;
    const sender = (msg.key.participant || from || "").replace(/[^0-9]/g,"");
    const text = msg.message.conversation || msg.message.extendedTextMessage?.text || "";
    console.log('Nouveau message de', from, ':', text);
    if (!text) return;
    const low = text.trim().toLowerCase();
    const isAdmin = sender.includes("769603581") || from.includes("769603581") || msg.key.fromMe;

    // --- COMMANDES SECTEUR (ADMIN) ---
    if (low.startsWith("cherche secteur")){
      if (!isAdmin){ await sock.sendMessage(from,{text:"Commande reservee a l admin Kolonell."}); return; }
      const rest = text.slice("cherche secteur".length).trim();
      // Format: "pharmacie Yoff" ou "restaurant, clinique Dakar"
      // On prend le dernier mot comme zone si 2+ mots et pas de virgule
      let secteursPart = rest, zone = "Dakar";
      if (!rest.includes(",") && rest.split(" ").length >= 2){
        const parts = rest.split(" ");
        zone = parts.pop();
        secteursPart = parts.join(" ");
      } else if (rest.includes(",")){
        // ex: "restaurant, clinique Dakar" -> zone = dernier mot
        const parts = rest.split(" ");
        const last = parts[parts.length-1];
        if (last.length>2 && !parseSecteurs(rest).includes(last)){ zone = last; secteursPart = rest.replace(new RegExp(" "+last+"$"),""); }
      }
      const secteurs = parseSecteurs(secteursPart);
      if (secteurs.length===0){ await sock.sendMessage(from,{text:"Utilise : cherche secteur pharmacie Yoff\nOu : cherche secteur restaurant, clinique Dakar"}); return; }
      let out = "KOLONELL - RECHERCHE SECTEUR\n\n";
      for (const s of secteurs){
        const r = searchSecteur(s, zone);
        out += "Secteur : " + r.item.secteur + "\nNiche : " + r.item.niche + "\nZone : " + r.item.zone + "\nClassement : " + r.item.tier + " - Score " + r.item.score + "/100\nLien : " + r.item.link + "\nPistes :\n- " + r.pistes.join("\n- ") + "\n\n";
      }
      out += "Relance : J+3, J+7, J+15, J+30\nRelais : " + KOLONELL_WA;
      await sock.sendMessage(from,{text:out});
      return;
    }

    if (low.startsWith("stats secteur") || low.startsWith("liste secteur")){
      if (!isAdmin){ await sock.sendMessage(from,{text:"Commande reservee a l admin."}); return; }
      const secteurTxt = text.replace(/^(stats secteur|liste secteur)/i,"").trim();
      const niche = resolveNiche(secteurTxt);
      const list = prospects.filter(p => norm(p.secteur)===norm(secteurTxt) || p.niche===niche);
      if (list.length===0){ await sock.sendMessage(from,{text:"Aucun prospect classe pour : " + (secteurTxt||"ce secteur") + "\nLance : cherche secteur " + (secteurTxt||"pharmacie") + " Dakar"}); return; }
      let out = "STATS SECTEUR : " + secteurTxt + "\nNiche : " + (niche||"libre") + "\nTotal : " + list.length + " prospect(s)\n\n";
      list.slice(-10).forEach((p,i)=>{ out += (i+1)+". " + p.secteur + " - " + p.zone + " - " + p.tier + " (" + p.score + ")\nLien : " + p.link + "\n"; });
      await sock.sendMessage(from,{text:out});
      return;
    }

    if (!text.startsWith('!')) return;
    const cmd = low;
    if (cmd==='!menu'){
      await sock.sendMessage(from,{text:'KOLONELL-BOT\n\n!doge -> Prix DOGE\n!mu -> Prix Micron\n!globalisation -> Discours 1mn\n\nADMIN :\ncherche secteur pharmacie Yoff\ncherche secteur restaurant, clinique Dakar\nstats secteur pharmacie\nliste secteur pharmacie'});
    }
    if (cmd==='!doge'){
      try{ const r=await axios.get('https://api.coingecko.com/api/v3/simple/price?ids=dogecoin&vs_currencies=usd'); await sock.sendMessage(from,{text:'DOGE: '+r.data.dogecoin.usd+' USD'}); }catch(e){ await sock.sendMessage(from,{text:'Erreur DOGE, reessaie'}); }
    }
    if (cmd==='!mu'){
      try{ const r=await axios.get('https://query1.finance.yahoo.com/v8/finance/chart/MU'); const p=r.data.chart.result[0].meta.regularMarketPrice; await sock.sendMessage(from,{text:'Micron (MU): '+p+' USD'}); }catch(e){ await sock.sendMessage(from,{text:'Erreur MU, reessaie'}); }
    }
    if (cmd==='!globalisation'){
      await sock.sendMessage(from,{text:'La mondialisation rapproche les peuples, mais elle creuse aussi les inegalites. Elle offre des opportunites immenses, mais exige que nous restions maitres de notre destin. A nous de la transformer en force de progres pour tous.'});
    }
  });
  if (!state.creds.registered){
    setTimeout(async()=>{ const code=await sock.requestPairingCode('221769603581'); console.log('TON CODE :',code); },3000);
  }
}
start();
