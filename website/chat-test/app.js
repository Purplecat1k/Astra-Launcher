const RELAY = "https://astra-launcherastra-launcher-chat.onrender.com";
const TEST_NAME = "AstraPhoneTest";
let profile = null;
let testUuid = "";
let busy = false;

const connectSection = document.getElementById("connect");
const chatSection = document.getElementById("chat");
const statusLine = document.getElementById("status");
const messageBox = document.getElementById("messages");
if ("serviceWorker" in navigator) navigator.serviceWorker.register("/chat-test/sw.js").catch(() => {});

async function api(path, options = {}) {
  const response = await fetch(RELAY + path, {
    ...options,
    headers: { ...(options.body ? {"Content-Type":"application/json"} : {}), ...(options.headers || {}) },
  });
  let data = {};
  try { data = await response.json(); } catch {}
  if (!response.ok) throw new Error(data.error || `Chat service returned HTTP ${response.status}.`);
  return data;
}

function cleanUuid(value) { return String(value || "").replaceAll("-", "").toLowerCase(); }

async function connect(name) {
  const result = await api(`/v1/profile?name=${encodeURIComponent(name)}`);
  profile = { uuid: cleanUuid(result.uuid), name: result.name };
  if (!/^[a-f0-9]{32}$/.test(profile.uuid)) throw new Error("Invalid profile returned by Minecraft Services.");
  const key = `astra-chat-test-${profile.uuid}`;
  testUuid = localStorage.getItem(key) || crypto.randomUUID().replaceAll("-", "");
  localStorage.setItem(key, testUuid);
  await api("/v1/contacts", {method:"POST",body:JSON.stringify({owner_uuid:profile.uuid,owner_name:profile.name,peer_uuid:testUuid,peer_name:TEST_NAME})});
  await api("/v1/contacts", {method:"POST",body:JSON.stringify({owner_uuid:testUuid,owner_name:TEST_NAME,peer_uuid:profile.uuid,peer_name:profile.name})});
  document.getElementById("connectedAs").textContent = `Testing chat for ${profile.name}`;
  connectSection.classList.add("hidden");
  chatSection.classList.remove("hidden");
  await refresh();
}

async function refresh() {
  if (!profile || busy) return;
  busy = true;
  try {
    const query = new URLSearchParams({profile_uuid:testUuid,peer_uuid:profile.uuid});
    const data = await api(`/v1/messages?${query}`);
    messageBox.innerHTML = data.messages.length ? data.messages.map(item => {
      const mine = cleanUuid(item.sender_uuid) === testUuid;
      const time = new Date(Number(item.created_at) * 1000).toLocaleTimeString([], {hour:"2-digit",minute:"2-digit"});
      return `<article class="bubble ${mine ? "mine" : ""}">${escapeHtml(item.body)}<time>${escapeHtml(time)}</time></article>`;
    }).join("") : `<p class="notice">Send a test message here. It should appear in the launcher chat on your PC.</p>`;
    messageBox.scrollTop = messageBox.scrollHeight;
  } catch (error) { statusLine.textContent = error.message; }
  finally { busy = false; }
}

function escapeHtml(value) { return String(value).replace(/[&<>"']/g, c => ({"&":"&amp;","<":"&lt;",">":"&gt;","\"":"&quot;","'":"&#39;"}[c])); }

document.getElementById("connectForm").addEventListener("submit", async event => {
  event.preventDefault();
  const button = event.currentTarget.querySelector("button");
  button.disabled = true;
  statusLine.textContent = "Looking up profile…";
  try { await connect(document.getElementById("profileName").value.trim()); statusLine.textContent = ""; }
  catch (error) { statusLine.textContent = error.message; }
  finally { button.disabled = false; }
});

document.getElementById("sendForm").addEventListener("submit", async event => {
  event.preventDefault();
  const input = document.getElementById("message");
  const body = input.value.trim();
  if (!body || !profile) return;
  const button = event.currentTarget.querySelector("button");
  button.disabled = true;
  try {
    await api("/v1/messages", {method:"POST",body:JSON.stringify({sender_uuid:testUuid,sender_name:TEST_NAME,recipient_uuid:profile.uuid,body})});
    input.value = "";
    await refresh();
  } catch (error) { statusLine.textContent = error.message; }
  finally { button.disabled = false; }
});

document.getElementById("changeProfile").addEventListener("click", () => {
  profile = null;
  testUuid = "";
  chatSection.classList.add("hidden");
  connectSection.classList.remove("hidden");
});

setInterval(refresh, 4000);
let installPrompt = null;
window.addEventListener("beforeinstallprompt", event => {
  event.preventDefault();
  installPrompt = event;
  document.getElementById("install").hidden = false;
});
document.getElementById("install").addEventListener("click", async () => {
  if (!installPrompt) return;
  await installPrompt.prompt();
  installPrompt = null;
});
