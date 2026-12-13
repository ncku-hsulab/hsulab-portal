// Apply before starting either ingress. Only the public keys go to Portal.
// Leaf keys are pinned, so automatic certificate renewal must not rotate them.
const namespace = "hsulab-production";
const resource = (kind, name, spec) => ({
  apiVersion: "cert-manager.io/v1",
  kind,
  metadata: { namespace, name },
  spec,
});
const authority = "connect-edge-ca";
const issuer = "connect-edge-issuer";
const items = [
  resource("Certificate", authority, {
    secretName: authority,
    isCA: true,
    commonName: authority,
    duration: "87600h",
    issuerRef: { name: "connect-selfsigned", kind: "Issuer" },
    privateKey: { algorithm: "ECDSA", size: 256, rotationPolicy: "Never" },
  }),
  resource("Issuer", issuer, { ca: { secretName: authority } }),
  ...["connect-gateway", "connect-web-terminal"].map((name) =>
    resource("Certificate", name, {
      secretName: name,
      commonName: name,
      duration: "2160h",
      renewBefore: "720h",
      issuerRef: { name: issuer, kind: "Issuer" },
      usages: ["digital signature", "client auth"],
      privateKey: { algorithm: "Ed25519", encoding: "PKCS8", rotationPolicy: "Never" },
    }),
  ),
];
console.log(JSON.stringify({ apiVersion: "v1", kind: "List", items }));
