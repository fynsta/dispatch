# OpenLDAP for the tests: a company directory under dc=example,dc=com, with people in ou=people, which anyone may read
# and cn=admin,dc=example,dc=com (password "secret") may write, as the tests and demos fill it.
FROM alpine:3.22
RUN apk add --no-cache openldap openldap-back-mdb && mkdir -p /run/openldap /var/lib/openldap/openldap-data
COPY slapd.conf /etc/openldap/slapd.conf
COPY base.ldif /base.ldif
RUN slapadd -f /etc/openldap/slapd.conf -l /base.ldif
EXPOSE 389
CMD ["slapd", "-d", "0", "-f", "/etc/openldap/slapd.conf", "-h", "ldap:///"]
