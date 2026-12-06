const test = require("node:test")
const assert = require("node:assert/strict")
const Model = require("../Model.js")

test("numericText keeps only plain decimal numbers", () => {
  const cases = [
    ["21", "21"],
    [" 12 ", "12"],
    ["-3.5", "-3.5"],
    [".5", "0.5"],
    ["12.50", "12.5"],
    ["1e3", ""],
    ["0x10", ""],
    ["Infinity", ""],
    ["NaN", ""],
    ["<img src=x>", ""],
    ["", ""],
    [null, ""],
    [undefined, ""]
  ]
  for (const [input, expected] of cases) assert.equal(Model.numericText(input), expected)
})

test("parseLocationFile handles valid, blank, and malformed location files", () => {
  assert.deepEqual(Model.parseLocationFile('{"name":"Austin","latitude":30.267,"longitude":-97.743}'), {
    name: "Austin", latitude: 30.267, longitude: -97.743
  })
  assert.deepEqual(Model.parseLocationFile('{"name":"  Austin  "}'), {
    name: "Austin", latitude: null, longitude: null
  })
  assert.deepEqual(Model.parseLocationFile('{"name":"X","latitude":"abc","longitude":2}'), {
    name: "X", latitude: null, longitude: null
  })
  assert.deepEqual(Model.parseLocationFile('{"name":"X","latitude":100,"longitude":0}'), {
    name: "X", latitude: null, longitude: null
  })
  const longName = Model.parseLocationFile(JSON.stringify({
    name: "n".repeat(300), latitude: 1, longitude: 2
  }))
  assert.equal(longName.name.length, 128)
  assert.deepEqual(Model.parseLocationFile("not json"), { name: "", latitude: null, longitude: null })
  assert.deepEqual(Model.parseLocationFile(""), { name: "", latitude: null, longitude: null })
})

test("wttrLocationQuery prefers coordinates and encodes names", () => {
  assert.equal(Model.wttrLocationQuery("", 30.267, -97.743), "30.267,-97.743")
  assert.equal(Model.wttrLocationQuery("New York", null, null), "New%20York")
  assert.equal(Model.wttrLocationQuery("Austin", null, null), "Austin")
  assert.equal(Model.wttrLocationQuery("Austin", 100, 0), "Austin")
  assert.equal(Model.wttrLocationQuery("", null, null), "")
})

test("parseGeocodingResults keeps rows with finite coordinates", () => {
  const raw = JSON.stringify({
    results: [
      { name: "Austin", latitude: 30.267, longitude: -97.743, admin1: "Texas", country: "United States" },
      { name: "Bad", latitude: "x", longitude: 2 },
      { name: "NoCoords" },
      { name: "NullCoords", latitude: null, longitude: null },
      { name: "Paris", latitude: "48.85", longitude: "2.35" }
    ]
  })
  assert.deepEqual(Model.parseGeocodingResults(raw), [
    { name: "Austin", description: "Texas, United States", latitude: 30.267, longitude: -97.743 },
    { name: "Paris", description: "", latitude: 48.85, longitude: 2.35 }
  ])
  assert.deepEqual(Model.parseGeocodingResults("not json"), [])
  assert.deepEqual(Model.parseGeocodingResults("{}"), [])
})

test("geocoding responses are bounded and range-checked", () => {
  assert.deepEqual(Model.parseGeocodingResults(JSON.stringify({ results: { length: 1000000000 } })), [])

  const many = Array.from({ length: 20 }, (_, i) => ({ name: `City ${i}`, latitude: i, longitude: i }))
  assert.equal(Model.parseGeocodingResults(JSON.stringify({ results: many })).length, 10)

  const rows = [
    { name: "Out", latitude: 100, longitude: 0 },
    { name: "Far", latitude: 0, longitude: 181 },
    { name: "Ok", latitude: -90, longitude: 180 },
    { name: "Long", latitude: 0, longitude: 0, admin1: "x".repeat(300), country: "y".repeat(300) }
  ]
  const parsed = Model.parseGeocodingResults(JSON.stringify({ results: rows }))
  assert.deepEqual(parsed.map((row) => row.name), ["Ok", "Long"])
  assert.equal(parsed[1].description.length, 200)

  const longName = Model.parseGeocodingResults(JSON.stringify({
    results: [{ name: "n".repeat(300), latitude: 1, longitude: 2 }]
  }))
  assert.equal(longName[0].name.length, 128)
})

test("locationCommit uses the selected suggestion or the typed name", () => {
  assert.deepEqual(Model.locationCommit("", [], 0), { name: "", latitude: null, longitude: null })
  assert.deepEqual(Model.locationCommit("Austin", [], 0), { name: "Austin", latitude: null, longitude: null })
  const suggestion = { name: "Austin", latitude: 1, longitude: 2 }
  assert.deepEqual(Model.locationCommit("Austin", [suggestion], 0), suggestion)
  assert.deepEqual(Model.locationCommit("Austin", [suggestion], 5), suggestion)
  assert.deepEqual(Model.locationCommit("Austin", [{ name: "Austin", latitude: 100, longitude: 0 }], 0), {
    name: "Austin", latitude: null, longitude: null
  })
  assert.deepEqual(Model.locationCommit("Austin", { length: 1 }, 0), {
    name: "Austin", latitude: null, longitude: null
  })
  assert.deepEqual(Model.locationCommit("Austin", [{ name: "Austin", latitude: "30.267", longitude: "-97.743" }], 0), {
    name: "Austin", latitude: 30.267, longitude: -97.743
  })
})

test("location names and coordinates are bounded", () => {
  assert.equal(Model.clampLocationName("x".repeat(300)).length, 128)
  assert.equal(Model.clampLocationName(42), "")
  assert.equal(Model.validCoordinates(-90, 180), true)
  assert.equal(Model.validCoordinates(91, 0), false)
  assert.equal(Model.validCoordinates(0, -181), false)
  assert.equal(Model.validCoordinates("x", 0), false)
  assert.deepEqual(Model.coordinatePair("30.5", "-97.5"), { latitude: 30.5, longitude: -97.5 })
  assert.equal(Model.coordinatePair(100, 0), null)
})

test("unit selection follows the override, country, then locale", () => {
  assert.equal(Model.shouldUseImperial("imperial", "en_GB", "Germany"), true)
  assert.equal(Model.shouldUseImperial("metric", "en_US", "United States"), false)
  assert.equal(Model.shouldUseImperial("auto", "en_GB", "United States"), true)
  assert.equal(Model.shouldUseImperial("auto", "en_US", ""), true)
  assert.equal(Model.shouldUseImperial("auto", "en_GB", "Germany"), false)
  assert.equal(Model.shouldUseImperial("auto", "en_LR", ""), true)
  assert.equal(Model.shouldUseImperial("auto", "my_MM", ""), true)
  assert.equal(Model.countryUsesImperial(""), null)
})

test("temperature formatting and conversion", () => {
  assert.equal(Model.roundedTemp("20.6"), "21")
  assert.equal(Model.roundedTemp("abc"), "")
  assert.equal(Model.celsiusToFahrenheit(0), 32)
  assert.equal(Model.celsiusToFahrenheit(100), 212)
  assert.equal(Model.formatTemp("21", false), "21°C")
  assert.equal(Model.formatTemp(21, true), "21°F")
  assert.equal(Model.formatTemp("", false), "")
})

test("wind labels and degree handling", () => {
  assert.equal(Model.windDirectionLabel(0), "N")
  assert.equal(Model.windDirectionLabel(45), "NE")
  assert.equal(Model.windDirectionLabel(180), "S")
  assert.equal(Model.windDirectionLabel(360), "N")
  assert.equal(Model.windDirectionLabel(-1), "")
  assert.equal(Model.windDirectionLabel(400), "")
  assert.equal(Model.windDirectionName(0), "North")
  assert.equal(Model.windDirectionName(225), "Southwest")
})

test("humidity, pressure, UV, and AQI buckets", () => {
  assert.equal(Model.humidityLabel(20), "Dry")
  assert.equal(Model.humidityLabel(40), "Comfortable")
  assert.equal(Model.humidityLabel(60), "Humid")
  assert.equal(Model.humidityLabel(80), "Very humid")
  assert.equal(Model.pressureLabel(990), "Low")
  assert.equal(Model.pressureLabel(1013), "Normal")
  assert.equal(Model.pressureLabel(1030), "High")
  assert.deepEqual(Model.uvInfo(0), { label: "Low", level: 0 })
  assert.deepEqual(Model.uvInfo(6), { label: "High", level: 2 })
  assert.deepEqual(Model.uvInfo(11), { label: "Extreme", level: 4 })
  assert.equal(Model.uvInfo(-1), null)
  assert.deepEqual(Model.aqiInfo(50), { label: "Good", level: 0 })
  assert.deepEqual(Model.aqiInfo(101), { label: "Unhealthy (sensitive)", level: 2 })
  assert.deepEqual(Model.aqiInfo(301), { label: "Hazardous", level: 5 })
  assert.equal(Model.aqiInfo("x"), null)
})

test("timeOf and hourly filtering", () => {
  assert.equal(Model.timeOf("2026-08-17T14:00"), "14:00")
  assert.equal(Model.timeOf("2026-08-17"), "")
  const report = {
    hourly: {
      time: ["2026-08-17T12:00", "2026-08-17T13:00", "2026-08-17T14:00"],
      temperature_2m: [20, 21, 22],
      precipitation_probability: [0, 10, 20],
      weather_code: [0, 1, 2],
      is_day: [1, 0, 1]
    }
  }
  const hours = Model.hourlyForecast(report, "2026-08-17T13:00")
  assert.equal(hours.length, 2)
  assert.deepEqual(hours[0], {
    time: "13:00", tempC: "21", tempF: "70", precipProb: "10", code: 1, night: true
  })
  assert.deepEqual(Model.hourlyForecast({}, ""), [])
})

test("daily forecast marks today and maps all fields", () => {
  const times = ["2026-08-17", "2026-08-18", "2026-08-19", "2026-08-20", "2026-08-21", "2026-08-22", "2026-08-23"]
  const report = {
    daily: {
      time: times,
      temperature_2m_max: [25, 26, 27, 28, 29, 30, 31],
      temperature_2m_min: [15, 16, 17, 18, 19, 20, 21],
      weather_code: [0, 1, 2, 3, 45, 61, 71],
      precipitation_probability_max: [5, 10, 15, 20, 25, 30, 35],
      uv_index_max: [6, 7, 8, 9, 10, 11, 12],
      sunrise: times.map((d) => `${d}T06:30`),
      sunset: times.map((d) => `${d}T20:30`)
    }
  }
  const days = Model.dailyForecast(report, "2026-08-17")
  assert.equal(days.length, 7)
  assert.equal(days[0].isToday, true)
  assert.deepEqual(days[0], {
    date: "2026-08-17", isToday: true, code: 0,
    maxC: "25", maxF: "77", minC: "15", minF: "59",
    precipProb: "5", uv: 6, sunrise: "06:30", sunset: "20:30"
  })
  assert.equal(Model.dailyForecast({}, "").length, 0)
})

test("todayExtras and AQI summary", () => {
  const report = {
    daily: {
      time: ["2026-08-17"],
      sunrise: ["2026-08-17T06:30"],
      sunset: ["2026-08-17T20:30"],
      uv_index_max: [6]
    }
  }
  assert.deepEqual(Model.todayExtras(report), { sunrise: "06:30", sunset: "20:30", uv: 6 })
  assert.equal(Model.todayExtras({}), null)
  assert.deepEqual(Model.aqiSummary({ current: { us_aqi: 42, pm2_5: 8.4, pm10: 12.6 } }), {
    aqi: 42, pm25: "8", pm10: "13", info: { label: "Good", level: 0 }
  })
  assert.equal(Model.aqiSummary({}), null)
})

test("current condition normalization and icon selection", () => {
  const current = Model.openMeteoCurrentCondition({
    current: {
      temperature_2m: 20.4, apparent_temperature: 19.6, relative_humidity_2m: 55,
      wind_speed_10m: 10, wind_direction_10m: 180, surface_pressure: 1013,
      weather_code: 1, is_day: 1
    }
  })
  assert.equal(current.temp_C, "20")
  assert.equal(current.temp_F, "69")
  assert.equal(current.windspeedKmph, "10")
  assert.equal(current.windspeedMiles, "6")
  assert.equal(current.openMeteoWeatherCode, 1)
  assert.equal(Model.openMeteoCurrentCondition({}), null)

  const day = Model.iconForCode(113, false)
  const night = Model.iconForCode(113, true)
  assert.ok(day.length > 0)
  assert.notEqual(day, night)
  assert.equal(Model.iconForOpenMeteoCode(0, false), day)
  assert.equal(Model.currentIcon({ openMeteoWeatherCode: 0, isDay: 1 }, ""), day)
  assert.equal(Model.currentIcon(null, "fallback"), "fallback")
  assert.equal(Model.provisionalCurrentIcon({}, day), day)
  assert.equal(Model.provisionalCurrentIcon({}, ""), "")
})

test("save completion follows the configured coordinate source", () => {
  assert.equal(Model.weatherResponseCompletesSave(true, "open-meteo"), true)
  assert.equal(Model.weatherResponseCompletesSave(true, "wttr"), false)
  assert.equal(Model.weatherResponseCompletesSave(false, "wttr"), true)
  assert.equal(Model.weatherResponseCompletesSave(false, "open-meteo"), false)
})

test("bareTempForDay uses dailyForecast fields", () => {
  const day = { maxC: "20", minC: "10", maxF: "68", minF: "50" }
  assert.equal(Model.bareTempForDay(day, "max", false), "20°")
  assert.equal(Model.bareTempForDay(day, "min", true), "50°")
  assert.equal(Model.bareTempForDay({}, "max", false), "")
  assert.equal(Model.bareTempForDay(null, "max", false), "")
})
