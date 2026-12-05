FROM nginxinc/nginx-unprivileged:stable-alpine

LABEL org.opencontainers.image.title="HFA SilverStrong"
LABEL org.opencontainers.image.description="Static healthcare telehealth portal served by Nginx"

USER root

RUN rm -rf /usr/share/nginx/html/* \
	&& chown -R 101:101 /usr/share/nginx/html /tmp /var/cache/nginx

COPY index.html manifest.webmanifest /usr/share/nginx/html/
COPY offline.js offline-uploads.js offline-session.js pharmacist.js hfa-numbering.js i18n.js hfa-ui.js country-data.js patient-registration.js portal-access.js security.js hfa-fhir.js privacy-centre.js session-guard.js clinical-sync.js mobile-money.js calls.js real-world.js governance-ui.js hfa-triage.js triage-assistant.js ambulance.js dispatch-ui.js hfa-medsafety.js care-tools-ui.js specimens-ui.js hfa-surveillance.js hfa-ai-eval.js ai-assist.js ai-centre.js nurse-workforce.js earnings.js care-plus.js coverage-ui.js validation.js service-worker.js /usr/share/nginx/html/
COPY assets/ /usr/share/nginx/html/assets/
COPY nginx.conf /etc/nginx/nginx.conf

USER 101

EXPOSE 8080

HEALTHCHECK --interval=30s --timeout=3s --start-period=5s --retries=3 \
	CMD wget -q -O /dev/null http://127.0.0.1:8080/healthz || exit 1

CMD ["nginx", "-g", "daemon off;"]
