package config

// The image that .github/workflows/postgresql-gateway-image.yml built from
// containers/postgresql-gateway. Change both values together.
const (
	defaultPostgreSQLGatewayImage   = "ghcr.io/furious-fury/hostforge-postgresql-gateway@sha256:84d7e5777c5b246bc53994028ea5f14f51368afc8f62d920a6dfc0eafada620a"
	defaultPostgreSQLGatewayVersion = "1.25.2"
)
