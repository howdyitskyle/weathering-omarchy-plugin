// weather.json holds {"name": ..., "latitude": ..., "longitude": ...} (see
// omarchy-weather-location, which owns the format). Missing, blank, or
// unparseable means the location is auto-detected from the IP address.

var GEOCODE_MAX_RESULTS = 10
var LOCATION_NAME_MAX = 128
var LOCATION_DESCRIPTION_MAX = 200

function clampString(value, max) {
  var s = String(value === undefined || value === null ? "" : value).replace(/^\s+|\s+$/g, "")
  return s.length > max ? s.slice(0, max) : s
}

function clampLocationName(value) {
  return typeof value === "string" ? clampString(value, LOCATION_NAME_MAX) : ""
}

function finiteNumber(value) {
  if (typeof value !== "number" && typeof value !== "string") return null
  var s = String(value).trim()
  if (s === "") return null
  var n = Number(s)
  return isFinite(n) ? n : null
}

function validCoordinates(latitude, longitude) {
  var lat = finiteNumber(latitude)
  var lon = finiteNumber(longitude)
  return lat !== null && lon !== null && lat >= -90 && lat <= 90 && lon >= -180 && lon <= 180
}

function coordinatePair(latitude, longitude) {
  if (!validCoordinates(latitude, longitude)) return null
  return { latitude: finiteNumber(latitude), longitude: finiteNumber(longitude) }
}

function parseLocationFile(raw) {
  var unset = { name: "", latitude: null, longitude: null }
  try {
    var data = JSON.parse(String(raw || ""))
    if (!data || typeof data !== "object") return unset

    var latitude = finiteNumber(data.latitude)
    var longitude = finiteNumber(data.longitude)
    var hasCoordinates = validCoordinates(latitude, longitude)
    return {
      name: clampLocationName(data.name),
      latitude: hasCoordinates ? latitude : null,
      longitude: hasCoordinates ? longitude : null
    }
  } catch (e) {
    return unset
  }
}

// wttr.in path segment for a configured location: exact coordinates when
// both are valid, the URL-encoded name as a fallback (hand-edited weather.json
// files may only carry a name), empty for IP auto-detect.
function wttrLocationQuery(location, latitude, longitude) {
  var coords = coordinatePair(latitude, longitude)
  if (coords) return coords.latitude + "," + coords.longitude

  var name = clampLocationName(location)
  return name === "" ? "" : encodeURIComponent(name)
}

// Open-Meteo geocoding response → suggestion rows for the location picker.
// The response is untrusted: require an array, cap iteration and lengths, and
// drop rows whose coordinates are not valid.
function parseGeocodingResults(raw) {
  try {
    var data = JSON.parse(String(raw || "{}"))
    var results = data && data.results
    if (!Array.isArray(results) || results.length === 0) return []

    var out = []
    var limit = Math.min(results.length, GEOCODE_MAX_RESULTS)
    for (var i = 0; i < limit; i++) {
      var r = results[i]
      if (!r || typeof r !== "object" || Array.isArray(r)) continue
      var name = clampLocationName(r.name)
      var coords = coordinatePair(r.latitude, r.longitude)
      if (name === "" || !coords) continue
      var region = [r.admin1, r.country].filter(function(part) {
        return typeof part === "string" && part !== ""
      }).join(", ")
      out.push({
        name: name,
        description: clampString(region, LOCATION_DESCRIPTION_MAX),
        latitude: coords.latitude,
        longitude: coords.longitude
      })
    }
    return out
  } catch (e) {
    return []
  }
}

function locationCommit(text, suggestions, selectedIndex) {
  var name = clampLocationName(text)
  if (name === "") return { name: "", latitude: null, longitude: null }

  var choices = Array.isArray(suggestions) ? suggestions : []
  var index = Math.max(0, Math.min(parseInt(selectedIndex, 10) || 0, choices.length - 1))
  var suggestion = choices[index]
  if (suggestion && typeof suggestion === "object") {
    var suggestionName = clampLocationName(suggestion.name)
    if (suggestionName !== "") {
      var coords = coordinatePair(suggestion.latitude, suggestion.longitude)
      return coords
        ? { name: suggestionName, latitude: coords.latitude, longitude: coords.longitude }
        : { name: suggestionName, latitude: null, longitude: null }
    }
  }
  return { name: name, latitude: null, longitude: null }
}

// Provider values are untrusted. Keep only a plain decimal number, as a
// canonical string; anything else (including markup) becomes empty.
function numericText(value) {
  if (value === undefined || value === null || value === "") return ""
  var s = String(value).trim()
  if (!/^[+-]?(?:\d+\.?\d*|\.\d+)$/.test(s)) return ""
  var n = Number(s)
  return isFinite(n) ? String(n) : ""
}

function roundedTemp(value) {
  if (value === undefined || value === null || value === "") return ""
  var n = parseFloat(String(value))
  return isNaN(n) ? "" : String(Math.round(n))
}

function celsiusToFahrenheit(value) {
  if (value === undefined || value === null || value === "") return ""
  var n = parseFloat(String(value))
  return isNaN(n) ? "" : (n * 9 / 5) + 32
}

function formatTemp(value, useImperial) {
  if (value === undefined || value === null || value === "") return ""
  return value + "°" + (useImperial ? "F" : "C")
}

function normalizedUnit(value) {
  return String(value || "").replace(/^\s+|\s+$/g, "").toLowerCase()
}

function localeUsesImperial(localeName) {
  var name = String(localeName || "").replace(".", "_")
  return /^en[_-]US($|[_.-])/.test(name) || /^en[_-]LR($|[_.-])/.test(name) || /^my($|[_.-])/.test(name)
}

function countryUsesImperial(countryName) {
  var country = String(countryName || "")
    .replace(/^\s+|\s+$/g, "")
    .replace(/[._-]+/g, " ")
    .toLowerCase()
  if (!country) return null
  if (country === "us" || country === "usa" || country === "united states" || country === "united states of america") return true
  if (country === "liberia" || country === "myanmar" || country === "burma") return true
  return false
}

function shouldUseImperial(unitOverride, localeName, countryName) {
  var unit = normalizedUnit(unitOverride)
  if (unit === "imperial") return true
  if (unit === "metric") return false

  var countryPreference = countryUsesImperial(countryName)
  if (countryPreference !== null) return countryPreference

  return localeUsesImperial(localeName)
}

function dayName(dateString, formatter) {
  if (!dateString) return ""
  var d = new Date(dateString + "T12:00:00")
  if (isNaN(d.getTime())) return ""
  if (formatter) return formatter(d)
  return ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"][d.getDay()]
}

// Open-Meteo bundles current conditions with the daily forecast request and
// answers far faster than wttr.in. Normalize them to wttr's
// current_condition shape so the panel can use either source
// interchangeably. Open-Meteo reports metric (°C, km/h).
function openMeteoCurrentCondition(dailyForecastReport) {
  var current = dailyForecastReport && dailyForecastReport.current ? dailyForecastReport.current : null
  if (!current || current.temperature_2m === undefined || current.temperature_2m === null) return null
  return {
    temp_C: roundedTemp(current.temperature_2m),
    temp_F: roundedTemp(celsiusToFahrenheit(current.temperature_2m)),
    FeelsLikeC: roundedTemp(current.apparent_temperature),
    FeelsLikeF: roundedTemp(celsiusToFahrenheit(current.apparent_temperature)),
    windspeedKmph: roundedTemp(current.wind_speed_10m),
    windspeedMiles: roundedTemp(current.wind_speed_10m * 0.621371),
    windDirection: current.wind_direction_10m,
    humidity: roundedTemp(current.relative_humidity_2m),
    pressureMb: roundedTemp(current.surface_pressure),
    openMeteoWeatherCode: current.weather_code,
    isDay: current.is_day
  }
}

// Compass label for a wind direction in degrees. 8-point, empty when the
// value is missing or out of range (Open-Meteo reports degrees from north).
function windDirectionLabel(deg) {
  var d = Number(deg)
  if (!isFinite(d) || d < 0 || d > 360) return ""
  var labels = ["N", "NE", "E", "SE", "S", "SW", "W", "NW"]
  return labels[Math.round(d / 45) % 8]
}

// UV index bucket: { label, level }. Level drives the accent color in the panel.
function uvInfo(uv) {
  var u = Number(uv)
  if (!isFinite(u) || u < 0) return null
  if (u <= 2) return { label: "Low", level: 0 }
  if (u <= 5) return { label: "Moderate", level: 1 }
  if (u <= 7) return { label: "High", level: 2 }
  if (u <= 10) return { label: "Very High", level: 3 }
  return { label: "Extreme", level: 4 }
}

// US AQI bucket: { label, level }. Level drives the badge color in the panel.
function aqiInfo(aqi) {
  var a = Number(aqi)
  if (!isFinite(a)) return null
  if (a <= 50) return { label: "Good", level: 0 }
  if (a <= 100) return { label: "Moderate", level: 1 }
  if (a <= 150) return { label: "Unhealthy (sensitive)", level: 2 }
  if (a <= 200) return { label: "Unhealthy", level: 3 }
  if (a <= 300) return { label: "Very Unhealthy", level: 4 }
  return { label: "Hazardous", level: 5 }
}

// "2026-08-17T14:00" -> "14:00". Open-Meteo returns local wall-clock times
// with timezone=auto, so the substring is already in the user's timezone.
function timeOf(iso) {
  var s = String(iso || "")
  return s.length >= 16 ? s.slice(11, 16) : ""
}

// Full-word compass label for a wind direction in degrees ("Northwest").
function windDirectionName(deg) {
  var d = Number(deg)
  if (!isFinite(d) || d < 0 || d > 360) return ""
  var labels = ["North", "Northeast", "East", "Southeast", "South", "Southwest", "West", "Northwest"]
  return labels[Math.round(d / 45) % 8]
}

function humidityLabel(h) {
  var v = Number(h)
  if (!isFinite(v)) return ""
  if (v < 30) return "Dry"
  if (v < 50) return "Comfortable"
  if (v < 70) return "Humid"
  return "Very humid"
}

function pressureLabel(p) {
  var v = Number(p)
  if (!isFinite(v)) return ""
  if (v < 1000) return "Low"
  if (v <= 1025) return "Normal"
  return "High"
}

// Highest temperature (metric or imperial) across the hourly window, as a
// display string ("24°") for the "Day Max" header.
function hourlyMaxTemp(hourly, useImperial) {
  var max = null
  var list = hourly || []
  for (var i = 0; i < list.length; i++) {
    var raw = useImperial ? list[i].tempF : list[i].tempC
    var n = parseFloat(String(raw))
    if (isFinite(n) && (max === null || n > max)) max = n
  }
  return max === null ? "" : Math.round(max) + "°"
}

// Next 24 hours of hourly data from the daily-forecast report (which now also
// carries hourly fields). Each entry: time, tempC/tempF, precipProb, code, night.
function hourlyForecast(report, nowIso) {
  var hourly = report && report.hourly ? report.hourly : null
  if (!hourly || !hourly.time) return []

  var now = String(nowIso || "")
  var out = []
  for (var i = 0; i < hourly.time.length && out.length < 24; i++) {
    var t = String(hourly.time[i] || "")
    if (t && now && t < now) continue
    var c = hourly.temperature_2m ? hourly.temperature_2m[i] : ""
    out.push({
      time: timeOf(t),
      tempC: roundedTemp(c),
      tempF: roundedTemp(celsiusToFahrenheit(c)),
      precipProb: hourly.precipitation_probability ? roundedTemp(hourly.precipitation_probability[i]) : "",
      code: hourly.weather_code ? hourly.weather_code[i] : null,
      night: hourly.is_day ? Number(hourly.is_day[i]) === 0 : false
    })
  }
  return out
}

// 7-day forecast (today + next six days) from the daily-forecast report.
function dailyForecast(report, todayString) {
  var daily = report && report.daily ? report.daily : null
  if (!daily || !daily.time) return []

  var out = []
  for (var i = 0; i < daily.time.length && out.length < 7; i++) {
    var date = String(daily.time[i] || "")
    var maxC = daily.temperature_2m_max ? daily.temperature_2m_max[i] : ""
    var minC = daily.temperature_2m_min ? daily.temperature_2m_min[i] : ""
    out.push({
      date: date,
      isToday: todayString ? date === String(todayString) : i === 0,
      code: daily.weather_code ? daily.weather_code[i] : null,
      maxC: roundedTemp(maxC),
      maxF: roundedTemp(celsiusToFahrenheit(maxC)),
      minC: roundedTemp(minC),
      minF: roundedTemp(celsiusToFahrenheit(minC)),
      precipProb: daily.precipitation_probability_max ? roundedTemp(daily.precipitation_probability_max[i]) : "",
      uv: daily.uv_index_max ? Number(daily.uv_index_max[i]) : null,
      sunrise: daily.sunrise ? timeOf(daily.sunrise[i]) : "",
      sunset: daily.sunset ? timeOf(daily.sunset[i]) : ""
    })
  }
  return out
}

// Today's key from the daily-forecast report (sunrise/sunset/uv max), or null.
function todayExtras(report) {
  var daily = report && report.daily ? report.daily : null
  if (!daily || !daily.time || daily.time.length === 0) return null
  return {
    sunrise: daily.sunrise ? timeOf(daily.sunrise[0]) : "",
    sunset: daily.sunset ? timeOf(daily.sunset[0]) : "",
    uv: daily.uv_index_max ? Number(daily.uv_index_max[0]) : null
  }
}

// Air quality summary from the air-quality report: US AQI plus PM2.5/PM10.
function aqiSummary(report) {
  var current = report && report.current ? report.current : null
  if (!current || current.us_aqi === undefined || current.us_aqi === null) return null
  var aqi = Number(current.us_aqi)
  if (!isFinite(aqi)) return null
  return {
    aqi: Math.round(aqi),
    pm25: current.pm2_5 !== undefined && current.pm2_5 !== null ? roundedTemp(current.pm2_5) : "",
    pm10: current.pm10 !== undefined && current.pm10 !== null ? roundedTemp(current.pm10) : "",
    info: aqiInfo(aqi)
  }
}

function currentIcon(current, fallback) {
  if (!current) return fallback || ""
  if (current.openMeteoWeatherCode !== undefined && current.openMeteoWeatherCode !== null)
    return iconForOpenMeteoCode(current.openMeteoWeatherCode, Number(current.isDay) === 0)
  if (current.weatherCode !== undefined && current.weatherCode !== null)
    return iconForCode(current.weatherCode, false)
  return fallback || ""
}

// wttr.in has no day/night flag. Use its icon only to fill an empty initial
// state, never to replace a day/night-aware icon resolved by Open-Meteo.
function provisionalCurrentIcon(current, resolvedIcon) {
  return resolvedIcon || currentIcon(current, "")
}

function weatherResponseCompletesSave(hasConfiguredCoordinates, source) {
  return hasConfiguredCoordinates ? source === "open-meteo" : source === "wttr"
}

function bareTempForDay(day, kind, useImperial) {
  if (!day) return ""
  var isMax = kind === "max"
  var v = useImperial
    ? (isMax ? day.maxF : day.minF)
    : (isMax ? day.maxC : day.minC)
  if (v === undefined || v === null || v === "") return ""
  return v + "°"
}

function iconForOpenMeteoCode(code, night) {
  var c = parseInt(String(code || "0"), 10)
  if (c === 0) return iconForCode(113, night)
  if (c === 1 || c === 2) return iconForCode(116, night)
  if (c === 3) return iconForCode(119, night)
  if (c === 45 || c === 48) return iconForCode(143, night)
  if (c === 51 || c === 53 || c === 55 || c === 56 || c === 57 || c === 61) return iconForCode(266, night)
  if (c === 63 || c === 65 || c === 66 || c === 67 || c === 80 || c === 81 || c === 82) return iconForCode(308, night)
  if (c === 71 || c === 73 || c === 75 || c === 77 || c === 85 || c === 86) return iconForCode(338, night)
  if (c === 95 || c === 96 || c === 99) return iconForCode(389, night)
  return iconForCode(119, night)
}

function iconForCode(code, night) {
  var c = parseInt(String(code || "0"), 10)
  switch (c) {
    case 113: return night ? "" : ""
    case 116: return night ? "" : ""
    case 119: case 122: return ""
    case 143: case 248: case 260: return night ? "\ue346" : "\ue313"
    case 176: case 263: case 353: return night ? "" : ""
    case 179: case 227: case 230: case 323: case 326: case 368: return night ? "" : ""
    case 182: case 185: case 281: case 284: case 311: case 314:
    case 317: case 320: case 350: case 362: case 365: case 374: case 377: return ""
    case 200: case 386: case 389: case 392: case 395: return ""
    case 266: case 293: case 296: case 299: case 302: case 305: case 308: case 356: case 359: return ""
    case 329: case 332: case 335: case 338: case 371: return ""
    default: return ""
  }
}

if (typeof module !== "undefined") {
  module.exports = {
    parseLocationFile: parseLocationFile,
    wttrLocationQuery: wttrLocationQuery,
    clampLocationName: clampLocationName,
    validCoordinates: validCoordinates,
    coordinatePair: coordinatePair,
    parseGeocodingResults: parseGeocodingResults,
    locationCommit: locationCommit,
    numericText: numericText,
    roundedTemp: roundedTemp,
    celsiusToFahrenheit: celsiusToFahrenheit,
    formatTemp: formatTemp,
    normalizedUnit: normalizedUnit,
    localeUsesImperial: localeUsesImperial,
    countryUsesImperial: countryUsesImperial,
    shouldUseImperial: shouldUseImperial,
    dayName: dayName,
    openMeteoCurrentCondition: openMeteoCurrentCondition,
    currentIcon: currentIcon,
    provisionalCurrentIcon: provisionalCurrentIcon,
    weatherResponseCompletesSave: weatherResponseCompletesSave,
    bareTempForDay: bareTempForDay,
    iconForOpenMeteoCode: iconForOpenMeteoCode,
    iconForCode: iconForCode,
    windDirectionLabel: windDirectionLabel,
    windDirectionName: windDirectionName,
    humidityLabel: humidityLabel,
    pressureLabel: pressureLabel,
    hourlyMaxTemp: hourlyMaxTemp,
    uvInfo: uvInfo,
    aqiInfo: aqiInfo,
    timeOf: timeOf,
    hourlyForecast: hourlyForecast,
    dailyForecast: dailyForecast,
    todayExtras: todayExtras,
    aqiSummary: aqiSummary
  }
}
