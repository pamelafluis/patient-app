# FHIR requests

Every request the app sends to the FHIR server. All of them come from the API (`apps/api/src`); the browser never calls the FHIR server directly. The seed and test scripts in `scripts/seed` also talk to FHIR servers and are not covered here.

The server must speak FHIR R4. When a request or its parameters change, update this file.

## At a glance

| Resource | Interaction | Used for |
|---|---|---|
| `Patient` | search | Patient list and name search |
| `Patient` | read | Chart header, edit form, before and after a save, brief |
| `Patient` | create | New patient |
| `Patient` | update | Edit patient |
| `Observation` | search | Latest vitals, vital trends and brief |
| `Condition` | search | Active conditions, history and brief |
| `MedicationRequest` | search, `_include` of `Medication` | Prescribed medications and brief |
| `MedicationStatement` | search | Reported medications and brief |
| `AllergyIntolerance` | search | History and brief |
| `Encounter` | search | History and brief |
| `Procedure` | search | History |
| `Immunization` | search | History and brief |

The app sends no `DELETE`, `PATCH`, batch, transaction or `$operation` requests, and does not read `/metadata`.

URLs below are relative to `FHIR_BASE_URL` and shown **decoded** for reading. On the wire, query values are URL-encoded (`|` becomes `%7C`, `,` becomes `%2C`).

## Common to every request

Implemented in [`fhir/client.ts`](../apps/api/src/fhir/client.ts).

### Base URL

`FHIR_BASE_URL` must use `https` (`http` is allowed only for localhost) and must not contain credentials. Any query string, fragment or trailing slash is removed.

### Headers

| Header | When | Value |
|---|---|---|
| `Accept` | Always | `application/fhir+json` |
| `Authorization` | A token is configured | `Bearer <token>` |
| `Content-Type` | `POST`, `PUT` | `application/fhir+json` |
| `If-Match` | `PUT`, when a version is known | The patient's `ETag`, for example `W/"3"` |

### Timeouts, retries and redirects

| Behaviour | Detail |
|---|---|
| Timeout | 10 seconds for each attempt |
| `401` | Configuration is reloaded and the request is retried once (any method) |
| `429`, `503` | `GET` only: up to 2 retries, after 300 ms and 600 ms. `Retry-After` is not read |
| `3xx` | Treated as an error. Redirects are never followed, so the token is not sent elsewhere |
| Cancellation | Reads in the list, patient read, chart and brief routes pass on the incoming request's abort signal. Create, update and the reads inside an update do not. On AWS, cancelling in the browser may not reach the Lambda |

### Errors

| FHIR server result | App API status | Message shown |
|---|---|---|
| `401`, `403` | 502 | FHIR credentials rejected |
| `404`, `410` | 404 | Patient not found |
| `409`, `412` | 409 | This record changed since you opened it |
| `429` | 503 | The FHIR server is busy. Try again shortly. |
| Timeout | 504 | The FHIR server timed out |
| Anything else, including network failure | 502 | The FHIR server returned an error |

The server's own error text is not passed on to the browser.

## Patient requests

Implemented in [`routes/patients.ts`](../apps/api/src/routes/patients.ts).

### List and search

App route: `GET /api/patients?name=&cursor=`

```
GET Patient?_elements=name,gender,birthDate,deceased&_sort=family&_count=10&_offset=0
GET Patient?_elements=name,gender,birthDate,deceased&_sort=family&_count=10&_offset=0&name=ada&name=lovelace
```

- The search text is split on spaces, and each word (at most 5) becomes its own `name` parameter, so all words must match.
- The web app waits 300 ms after typing and searches only with 2 or more characters. Shorter text lists everyone.
- Further pages follow the server's `next` link (see [Paging](#paging)).
- Only `Patient` entries in the bundle are used.

### Read

```
GET Patient/{id}
```

Sent when:

- a chart summary loads (`GET /api/patients/{id}/summary`)
- the edit drawer opens (`GET /api/patients/{id}`)
- a save starts, and again if the server rejects the save as a conflict
- a brief is prepared

The response's `ETag` header is kept as the patient's version.

### Create

App route: `POST /api/patients`

```
POST Patient

{
  "resourceType": "Patient",
  "name": [{ "use": "official", "family": "Lovelace", "given": ["Ada"] }],
  "gender": "female",
  "birthDate": "1815-12-10"
}
```

- Input is validated before anything is sent. `given` is left out if empty.
- No `If-None-Exist` header, so the server does not check for duplicates on the app's behalf.
- No `Prefer` header. The app expects the created resource in the response body.

### Update

App route: `PUT /api/patients/{id}`. It is a read followed by a write:

1. `GET Patient/{id}` fetches the full current resource.
2. If the version the user opened differs from the current `ETag`, the app returns a conflict and sends no `PUT`.
3. `PUT Patient/{id}` with `If-Match: <version the user opened>` sends the full resource.
4. If the server answers `409` or `412`, `GET Patient/{id}` runs again so the user sees the current values.

What changes in the resource:

- Only the chosen name's `family` and `given`, plus `gender` and `birthDate`. Other names, identifiers and extensions are carried through. If there is no name, an `official` one is added.
- The `SUBSETTED` tag is removed if present.

If the server gave no `ETag`, `If-Match` is left out and the user is told that conflict protection wasn't available.

## Chart summary requests

App route: `GET /api/patients/{id}/summary`, implemented in [`routes/chart.ts`](../apps/api/src/routes/chart.ts). Sent when a chart opens, and ahead of time when the pointer rests on a patient row for 150 ms.

The patient read and the four searches below run in parallel. If vitals, conditions or medications fail, that section shows an error and the rest of the chart loads. If the patient read fails, the whole request fails.

### Latest vitals

```
GET Observation?patient={id}
    &code=http://loinc.org|85354-9,http://loinc.org|55284-4,http://loinc.org|8867-4,
          http://loinc.org|8310-5,http://loinc.org|9279-1,http://loinc.org|59408-5,
          http://loinc.org|2708-6
    &_sort=-date&_count=50&_offset=0
```

| Vital | LOINC codes |
|---|---|
| Blood pressure | `85354-9`, `55284-4` (systolic `8480-6` and diastolic `8462-4` are read from components) |
| Heart rate | `8867-4` |
| Temperature | `8310-5` |
| Respiration | `9279-1` |
| SpO₂ | `59408-5`, `2708-6` |

**Fallback:** if a vital has no usable reading in that page and the server returned a `next` link, the app searches for that vital alone, with its codes only and `_count=5`. This adds up to 5 requests.

Readings with status `cancelled` or `entered-in-error`, or with no usable value, are skipped.

### Active conditions

```
GET Condition?patient={id}&clinical-status=active,recurrence,relapse&_count=50
```

Conditions verified as `refuted` or `entered-in-error` are hidden.

### Active medications

```
GET MedicationRequest?patient={id}&status=active&_include=MedicationRequest:medication&_count=50
GET MedicationStatement?patient={id}&status=active&_count=50
```

- The two are listed separately as "Prescribed" and "Reported", never merged or de-duplicated.
- If one search fails, the other is still shown, with a note saying which half is missing.
- Medication names come from the inline concept, an included or contained `Medication`, or the reference's display text.

The summary reads only the first page of conditions and medications. A `next` link marks the list as having more.

## Vital trend requests

App route: `GET /api/patients/{id}/vitals/{kind}?cursor=`. Sent when the "Vitals trends" tab is open, one vital at a time.

```
GET Observation?patient={id}&code=http://loinc.org|8867-4&_sort=-date&_count=50&_offset=0
```

`code` holds the codes for the chosen vital. Further pages follow the `next` link.

## Full history requests

App route: `GET /api/patients/{id}/history/{section}?cursor=`. Nothing is sent until the "Full history" tab is open, and only for the section selected.

| Section | Request |
|---|---|
| Conditions | `GET Condition?patient={id}&clinical-status=resolved,inactive,remission&_count=20` |
| Medications | `GET MedicationRequest?patient={id}&status=completed,stopped,on-hold&_include=MedicationRequest:medication&_count=20` |
| Medications | `GET MedicationStatement?patient={id}&status=completed,stopped,on-hold&_count=20` |
| Allergies | `GET AllergyIntolerance?patient={id}&_count=20` |
| Encounters | `GET Encounter?patient={id}&_sort=-date&_count=20` |
| Procedures | `GET Procedure?patient={id}&_sort=-date&_count=20` |
| Immunizations | `GET Immunization?patient={id}&_sort=-date&_count=20` |

- Records marked `entered-in-error`, and refuted conditions, are hidden.
- Medications sends both searches in parallel. Unlike the summary, if either fails the whole section fails.
- Conditions, medications and allergies request no sort order.

## Brief requests

App route: `POST /api/patients/{id}/brief`, implemented in [`routes/brief.ts`](../apps/api/src/routes/brief.ts) and [`brief/facts.ts`](../apps/api/src/brief/facts.ts). Sent only when the user asks for a brief. All are reads; nothing is written, and no model is called.

| Request | Notes |
|---|---|
| `GET Patient/{id}` | For age, gender, deceased status and the blood pressure age rule |
| `GET Encounter?patient={id}&_sort=-date&date=lt{asOf}&_count=20` | Sets the "changed since" date. The vital searches wait for it |
| The [latest vitals](#latest-vitals) search, with its per-vital fallback | As for the chart |
| `GET Observation?patient={id}&code={one vital}&date=le{since}&_sort=-date&_count=5&_offset=0` | The earlier reading: only if the latest is after `since`, none that old is in the first page, and there are more pages |
| The [active conditions](#active-conditions) and [active medications](#active-medications) searches | As for the chart |
| `GET AllergyIntolerance?patient={id}&_count=20` | First page only, with no sort order ([bug 3](bugs.md)) |
| `GET Immunization?patient={id}&_sort=-date&_count=20` | First page only |

A section that fails, or has a `next` link, is named in the brief as not included (encounters only when no last visit was found). If every section fails, the brief fails.

## Paging

Implemented in [`fhir/paging.ts`](../apps/api/src/fhir/paging.ts).

- The app follows the bundle's `next` link as the server gave it, and never builds page URLs itself.
- The browser gets the link as a signed cursor (HMAC-SHA256). The API rejects a cursor that was altered, or that points outside the configured FHIR server's origin and base path.
- An `http` link to the same host is upgraded to `https`.
- For medication history, the cursor holds one link for each of the two resource types. A type with no more pages is not requested again.

### Why `_offset=0`

The patient list and the Observation searches add `_offset=0`. In those searches one resource can match twice (several names, several codes), and HAPI then returned short pages with no `next` link, silently losing results. Asking for offset paging avoids this.

## What a server needs to support

| Feature | Used by |
|---|---|
| `_count`, `next` links | All searches |
| `_sort` (`family`, `-date`) | Patient list, Observation, Encounter, Procedure, Immunization |
| `_elements` | Patient list |
| `_offset` | Patient list, Observation |
| `date=lt…`, `date=le…` | Brief (`Encounter`, `Observation`) |
| `_include=MedicationRequest:medication` | Medications |
| Comma-separated (OR) values | `code`, `clinical-status`, `status` |
| Repeated `name` (AND) | Patient search |
| `ETag` and `If-Match` | Conflict protection (optional) |
