// ESP32 oscilloscope streamer over USB serial (written for ESP32-C3 Super Mini; macros cover ESP32 and S3).
// Needs Arduino core esp32 v3.x. For C3/S3 set Tools > USB CDC On Boot: Enabled.
// Same protocol as the Nano. Commands: '1' start, '0' stop, 'F' / 'M' / 'S' sample rate.
// Packet: 0xA5, 0x5B (12-bit device), count, uint16 little-endian samples, XOR checksum.

#include "esp_adc/adc_continuous.h"

#if CONFIG_IDF_TARGET_ESP32
  #define ADC_PIN 34                                  // ADC1 pin (32-39)
  #define ADC_FORMAT ADC_DIGI_OUTPUT_FORMAT_TYPE1
  #define ADC_VALUE(p) ((p)->type1.data)
#else
  #if CONFIG_IDF_TARGET_ESP32S3
    #define ADC_PIN 1                                 // ADC1 pin (GPIO1-10)
  #else
    #define ADC_PIN 3                                 // C3: ADC1 pins are GPIO0-4 (avoid GPIO2, strapping pin)
  #endif
  #define ADC_FORMAT ADC_DIGI_OUTPUT_FORMAT_TYPE2
  #define ADC_VALUE(p) ((p)->type2.data)
#endif

const uint8_t BATCH = 64;
const uint32_t RATE_F = 80000, RATE_M = 40000, RATE_S = 20000;   // C3 continuous mode max is ~83 kS/s

adc_continuous_handle_t adc = NULL;
adc_continuous_config_t cfg = {};
adc_digi_pattern_config_t pat = {};
bool streaming = false;
esp_err_t initErr = ESP_OK;
uint16_t batch[BATCH];
uint8_t nb = 0;
uint16_t prevV = 0xFFFF;             // last raw sample, for the 2-sample sliding average

void adcSetup() {
  adc_continuous_handle_cfg_t hc = {};
  hc.max_store_buf_size = 8192;
  hc.conv_frame_size = 256;
  esp_err_t e = adc_continuous_new_handle(&hc, &adc);
  if (e) initErr = e;

  adc_unit_t unit;
  adc_channel_t ch;
  e = adc_continuous_io_to_channel(ADC_PIN, &unit, &ch);
  if (e) initErr = e;
  pat.atten = ADC_ATTEN_DB_12;          // about 0 to 3.1 V usable
  pat.channel = ch;
  pat.unit = unit;
  pat.bit_width = ADC_BITWIDTH_12;

  cfg.pattern_num = 1;
  cfg.adc_pattern = &pat;
  cfg.sample_freq_hz = RATE_F;
  cfg.conv_mode = ADC_CONV_SINGLE_UNIT_1;
  cfg.format = ADC_FORMAT;
  e = adc_continuous_config(adc, &cfg);
  if (e) initErr = e;
}

void drain() {
  uint8_t tmp[256];
  uint32_t n = 0;
  while (adc_continuous_read(adc, tmp, sizeof(tmp), &n, 0) == ESP_OK) {}
}

void startAdc() {
  nb = 0; prevV = 0xFFFF;
  esp_err_t e = adc_continuous_start(adc);
  if (e) { Serial.printf("ERR start: %s\n", esp_err_to_name(e)); return; }
  streaming = true;
}
void stopAdc()  { adc_continuous_stop(adc); streaming = false; drain(); }

void setRate(uint32_t hz) {
  bool was = streaming;
  if (was) stopAdc();
  cfg.sample_freq_hz = hz;
  adc_continuous_config(adc, &cfg);
  if (was) startAdc();
}

void sendBatch() {
  uint8_t pkt[3 + BATCH * 2 + 1];
  uint8_t x = 0;
  pkt[0] = 0xA5; pkt[1] = 0x5B; pkt[2] = BATCH;
  for (uint8_t i = 0; i < BATCH; i++) {
    uint8_t lo = batch[i] & 0xFF, hi = batch[i] >> 8;
    x ^= lo ^ hi;
    pkt[3 + 2 * i] = lo;
    pkt[4 + 2 * i] = hi;
  }
  pkt[3 + BATCH * 2] = x;
  Serial.write(pkt, sizeof(pkt));
}

void setup() {
  Serial.setTxBufferSize(8192);
  Serial.begin(2000000);                // ignored on native USB; must match BAUD in scope.js on a UART bridge board
  adcSetup();
}

void loop() {
  while (Serial.available() > 0) {
    char c = Serial.read();
    if (c == '1' && !streaming) {
      if (initErr) Serial.printf("ERR init: %s\n", esp_err_to_name(initErr));   // text is ignored by the web page
      else startAdc();
    }
    else if (c == '0' && streaming) stopAdc();
    else if (c == 'F') setRate(RATE_F);
    else if (c == 'M') setRate(RATE_M);
    else if (c == 'S') setRate(RATE_S);
  }
  if (!streaming) { delay(1); return; }

  uint8_t raw[512];
  uint32_t n = 0;
  if (adc_continuous_read(adc, raw, sizeof(raw), &n, 10) != ESP_OK) return;
  for (uint32_t i = 0; i + SOC_ADC_DIGI_RESULT_BYTES <= n; i += SOC_ADC_DIGI_RESULT_BYTES) {
    adc_digi_output_data_t *p = (adc_digi_output_data_t *)&raw[i];
    uint16_t v = ADC_VALUE(p) & 0x0FFF;
    batch[nb++] = (prevV == 0xFFFF) ? v : (v + prevV) >> 1;   // smooths noise, keeps the full rate
    prevV = v;
    if (nb == BATCH) { sendBatch(); nb = 0; }
  }
}