# Pedidos de almacén con SAP CAP (Node.js) y SAP BTP

API OData V4 para gestionar pedidos de un almacén, construida con el **SAP Cloud Application Programming Model (CAP)** en Node.js. Funciona con SQLite en local y con **SAP HANA Cloud** en producción, y se despliega como **MTA en SAP BTP Cloud Foundry**.

**Stack:** CAP 9.6 · Node.js · CDS · OData V4 · SQLite · SAP HANA Cloud (HDI) · MTA Build Tool · Cloud Foundry

---

## Qué hace

- Pedidos con posiciones (producto, cantidad, precio unitario) y prioridad de envío: **Estándar**, **Exprés** o **Urgente**.
- **Campos calculados** en cada lectura, sin guardarlos en la base de datos: número de posiciones, importe total y coste de envío.
- **Validaciones de negocio:** cantidades enteras mayores que 0 y precios no negativos, también en la creación profunda (pedido con sus posiciones en una sola petición).
- **Acción `confirm`:** confirma un pedido. Un pedido confirmado ya no se puede modificar, borrar ni ampliar con posiciones.

### Reglas de envío

```
coste = (5 € por pedido + 0,50 € por unidad) × multiplicador
multiplicador: Estándar 1 · Exprés 1,5 · Urgente 2,5
envío gratis en pedidos Estándar desde 500 €
```

| Cliente | Prioridad | Posiciones | Total | Envío | Por qué |
|---|---|---|---|---|---|
| Alpha Retail | Estándar | 2 | 628,00 | 0,00 | Supera 500 € |
| Beta Logistics | Exprés | 1 | 60,00 | 45,00 | (5 + 50 × 0,5) × 1,5 |
| Gamma Stores | Urgente | 1 | 47,50 | 25,00 | (5 + 10 × 0,5) × 2,5 |

## Estructura

```
├── db/
│   ├── schema.cds                  # Modelo: tipos enum, entidades, composición
│   └── data/                       # Datos de ejemplo (CSV con UUID reales)
├── srv/
│   ├── warehouse-service.cds       # Servicio OData en /warehouse con la acción confirm
│   └── warehouse-service.js        # Validaciones, campos calculados y acción
├── tests.http                      # Peticiones de prueba listas para ejecutar
├── package.json                    # SQLite en local, HANA con el perfil production
└── mta.yaml                        # Descriptor de despliegue en BTP
```

---

## Decisiones de diseño

**Modelo ([`db/schema.cds`](db/schema.cds))**
- Aspectos estándar de CAP: `cuid` genera las claves UUID y `managed` rellena quién y cuándo creó o modificó cada pedido.
- Tipos `enum` para prioridad y estado, con valores por defecto.
- **Composición** pedido → posiciones: las posiciones pertenecen al pedido y se crean y borran con él.
- Campos `virtual` para los importes: no generan columnas, así nunca quedan desincronizados con las posiciones.

**Campos calculados sin el problema N+1 ([`srv/warehouse-service.js`](srv/warehouse-service.js))**
- Si la petición trae `$expand=items`, se usan esas posiciones.
- Si no, se leen las de **todos los pedidos del resultado en una sola consulta** (`where order_ID in (...)`), en lugar de una consulta por pedido. Con 100 pedidos son 1 consulta, no 100.
- Los `Decimal` se convierten con `Number()`, porque en HANA pueden llegar como texto.
- Si el cliente usa `$select` sin pedir `priority`, el handler la lee aparte. Sin esto, `GET /Orders?$select=customer,shippingCost` calculaba un envío erróneo. Lo detecté probando distintas combinaciones de `$select`.

**Reglas de negocio**
- Validaciones en handlers `before`, con errores 400 que indican el campo exacto (`items[0]/quantity`), para que una interfaz Fiori pueda marcarlo.
- Bloqueo de pedidos confirmados con 409 (*Conflict*) en `UPDATE`, `DELETE` y en las posiciones.
- La acción `confirm` devuelve el pedido leído **a través del servicio**, para que la respuesta incluya los campos calculados.

**Configuración por entorno ([`package.json`](package.json))**
- Versiones fijadas (`@cap-js/hana` 2.5.1 con `@sap/cds` 9.6.1): las versiones nuevas de `@cap-js/hana` exigen otra versión de CAP y la instalación falla con `ERESOLVE`.
- `auth: dummy` porque es un proyecto de demostración. En un entorno real se añadiría XSUAA con `cds add xsuaa`.

---

## Cómo ejecutarlo

**En local:**

```bash
npm ci
npx cds watch
```

Abre `http://localhost:4004/warehouse/Orders` o lanza las peticiones de [`tests.http`](tests.http).

**En SAP BTP** (subcuenta con Cloud Foundry y SAP HANA Cloud; sirve la cuenta trial):

```bash
mbt build
cf login -a <endpoint-api-de-tu-subcuenta>
cf deploy mta_archives/warehouse-orders_1.0.0.mtar
cf apps
```

`cf apps` debe mostrar `warehouse-orders-srv` arrancado (1/1). Que `warehouse-orders-db-deployer` aparezca detenido es normal: crea las tablas en HANA y termina.

## Resultado de las pruebas

```
GET /warehouse/Orders
  Alpha Retail    itemCount 2  totalAmount 628   shippingCost 0
  Beta Logistics  itemCount 1  totalAmount 60    shippingCost 45
  Gamma Stores    itemCount 1  totalAmount 47.5  shippingCost 25

POST Orders(...)/confirm               -> 200, status "C"
POST Orders(...)/confirm (otra vez)    -> 409 El pedido ya estaba confirmado
PATCH pedido confirmado                -> 409 El pedido ya está confirmado y no se puede modificar
POST pedido con quantity 0             -> 400 target items[0]/quantity
POST confirm de pedido sin posiciones  -> 400 No se puede confirmar un pedido sin posiciones
```

---

## Lo que aprendí

- **Modelado CDS:** aspectos reutilizables (`cuid`, `managed`), enums, composiciones y campos virtuales.
- **Handlers en CAP:** `before` para validar, `after` para enriquecer y `on` para acciones propias.
- **Rendimiento:** detectar y evitar el patrón N+1 al calcular datos derivados.
- **Diferencias SQLite / HANA:** tipos que se comportan distinto según la base de datos.
- **Despliegue MTA:** módulos, contenedor HDI, perfiles de producción y verificación con la CLI de `cf`.
- **Gestión de dependencias:** fijar versiones cuando una dependencia rompe la compatibilidad.

## Próximos pasos

- Interfaz Fiori Elements con anotaciones `@UI`.
- Autenticación con XSUAA y roles (`@restrict`) para separar quién crea y quién confirma pedidos.
- Pruebas automáticas con `cds.test`.
