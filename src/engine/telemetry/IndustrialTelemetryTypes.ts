export type IndustrialProtocol = 'MQTT' | 'OPC_UA' | 'MODBUS_TCP' | 'MODBUS_RTU' | 'MTCONNECT';
export type TelemetryDataSource = 'LIVE' | 'TEST-HARNESS' | 'SIMULATED' | 'OFFLINE';
export type TelemetryDataQuality = 'GOOD' | 'UNCERTAIN' | 'BAD' | 'STALE' | 'INVALID';

export type SignalType =
  | 'TEMPERATURE'
  | 'VIBRATION'
  | 'PRESSURE'
  | 'ROTARY_VELOCITY'
  | 'RPM'
  | 'CURRENT'
  | 'VOLTAGE'
  | 'ACCELERATION'
  | 'FLOW'
  | 'STATE'
  | 'LOAD'
  | 'POSITION'
  | 'POWER'
  | 'TORQUE'
  | 'HUMIDITY'
  | 'EXECUTION_STATE'
  | 'ALARM'
  | 'CUSTOM';

export type EngineeringUnit =
  | 'CELSIUS'
  | 'FAHRENHEIT'
  | 'KELVIN'
  | 'MM_S'
  | 'IN_S'
  | 'KPA'
  | 'BAR'
  | 'PSI'
  | 'RPM'
  | 'RAD_S'
  | 'AMPERE'
  | 'AMPERES'
  | 'MILLIAMPERE'
  | 'VOLT'
  | 'VOLTS'
  | 'WATT'
  | 'KILOWATT'
  | 'NM'
  | 'L_MIN'
  | 'GPM'
  | 'M3_H'
  | 'PERCENT'
  | 'STATUS_CODE'
  | 'NONE'
  | 'G_ACCEL';

export interface RawTelemetryPacket {
  packetId: string;
  connectorId: string;
  protocol: IndustrialProtocol;
  source: TelemetryDataSource;
  rawPayload: {
    nodeId?: string;
    topic?: string;
    address?: number;
    registerAddress?: number;
    registerType?: string;
    dataType?: string;
    dataItemId?: string;
    name?: string;
    displayName?: string;
    deviceId: string;
    signalType: string;
    value: unknown;
    unit: string;
    quality?: TelemetryDataQuality;
    statusCode?: number;
    timestamp: string;
    serverTimestamp?: string;
    sequenceNumber: number;
    calibrationVersion?: string;
    schemaVersion?: string;
    metadata?: Record<string, unknown>;
  };
  receivedAtMs: number;
  transportMeta?: Record<string, unknown>;
}

export interface IndustrialTelemetryEvent {
  eventId: string;
  packetId?: string;
  connectorId: string;
  protocol?: IndustrialProtocol;
  deviceId: string;
  signalType: SignalType;
  value: unknown;
  unit: EngineeringUnit | string;
  quality: TelemetryDataQuality | string;
  timestamp?: string;
  timestampIso?: string;
  sourceTimestampMs?: number;
  receivedAt?: string;
  receivedAtMs?: number;
  ingestTimestampMs?: number;
  sequenceNumber: number;
  source?: TelemetryDataSource;
  sourceChannel?: TelemetryDataSource;
  calibrationVersion?: string;
  schemaVersion?: string;
  provenanceId?: string;
  metadata?: Record<string, unknown>;
}

export interface OPCUAConnectorConfig {
  connectorId: string;
  protocol?: IndustrialProtocol;
  endpointUrl: string;
  securityMode: 'None' | 'Sign' | 'SignAndEncrypt';
  securityPolicy: string;
  authType?: 'Anonymous' | 'UserPassword' | 'Certificate';
  nodeMappings: Array<{
    nodeId: string;
    displayName: string;
    deviceId: string;
    signalType: string;
    unit: string;
    samplingIntervalMs: number;
    queueSize: number;
  }>;
  timeoutMs?: number;
  autoReconnect?: boolean;
}

export interface MQTTConnectorConfig {
  connectorId: string;
  protocol?: IndustrialProtocol;
  brokerUrl: string;
  clientId: string;
  tlsEnabled: boolean;
  tlsCaCert?: string;
  topicSubscriptions: Array<{
    topic: string;
    qos: number;
    signalType: string;
    unit: string;
    deviceId: string;
  }>;
  keepAliveSec?: number;
  reconnectBackoffMs?: number;
  maxReconnectAttempts?: number;
  deduplicationWindowMs?: number;
}

export interface ModbusConnectorConfig {
  connectorId: string;
  protocol?: IndustrialProtocol;
  mode: 'TCP' | 'RTU';
  host: string;
  port: number;
  slaveId: number;
  registerMappings: Array<{
    address: number;
    registerType: 'COIL' | 'DISCRETE_INPUT' | 'INPUT_REGISTER' | 'HOLDING_REGISTER';
    dataType: 'INT16' | 'UINT16' | 'INT32' | 'FLOAT32_BE' | 'FLOAT32_LE';
    scale: number;
    offset: number;
    deviceId: string;
    signalType: string;
    unit: string;
    description?: string;
  }>;
  pollIntervalMs?: number;
  pollingIntervalMs?: number;
  timeoutMs?: number;
  crcValidation: boolean;
}

export interface MTConnectConnectorConfig {
  connectorId: string;
  protocol?: IndustrialProtocol;
  agentUrl: string;
  deviceId: string;
  dataItems: Array<{
    id: string;
    name: string;
    type: string;
    category: string;
    signalType: string;
    unit: string;
  }>;
  pollingIntervalMs?: number;
  sampleBufferLength?: number;
  timeoutMs?: number;
}

export type SequenceValidationStatus = 'IN_ORDER' | 'DUPLICATE' | 'GAP_DETECTED' | 'REORDERED';

export interface SequenceValidationResult {
  status?: SequenceValidationStatus;
  expectedSequence: number;
  receivedSequence?: number;
  actualSequence?: number;
  isAcceptable?: boolean;
  isValid?: boolean;
  gapDetected?: boolean;
  gapSize?: number;
  isDuplicate?: boolean;
  isOutofOrder?: boolean;
}

export type DropReason =
  | 'BUFFER_OVERFLOW'
  | 'SCHEMA_VIOLATION'
  | 'SCHEMA_MISMATCH'
  | 'INVALID_SCHEMA'
  | 'OUT_OF_BOUNDS'
  | 'INVALID_TIMESTAMP'
  | 'CLOCK_DRIFT_EXCEEDED'
  | 'BAD_QUALITY_GATE'
  | 'SECURITY_VIOLATION'
  | 'AUTHENTICATION_FAILURE'
  | 'DUPLICATE';

export interface DroppedTelemetryRecord {
  dropId?: string;
  timestamp?: string;
  timestampMs?: number;
  droppedAtMs?: number;
  packetId?: string;
  connectorId: string;
  protocol?: IndustrialProtocol;
  deviceId?: string;
  sequenceNumber?: number;
  reason: DropReason;
  rawPayload?: unknown;
  rawPayloadSnippet?: string;
  details: string;
}

export type TimestampClassification = 'VALID' | 'LATE' | 'OUT_OF_ORDER' | 'STALE' | 'CLOCK_DRIFT' | 'FUTURE' | 'INVALID';

export interface TimestampValidationResult {
  classification: TimestampClassification;
  driftMs: number;
  driftThresholdMs?: number;
  isValid?: boolean;
  isAcceptable?: boolean;
  reason?: string;
}

export interface SchemaValidationResult {
  isValid: boolean;
  errorCode?: string;
  errorMessage?: string;
  errors?: string[];
  validatedFields?: {
    hasValidDevice: boolean;
    hasValidTimestamp: boolean;
    hasValidSignalType: boolean;
    hasValidUnit: boolean;
    hasValidProvenance: boolean;
    withinPhysicalBounds: boolean;
  };
}

export interface AnomalyInferenceProvenance {
  inferenceId: string;
  inputTelemetryHash: string;
  modelVersion: string;
  inferenceTimestamp: string;
  anomalyScore: number;
  threshold: number;
  decision: 'NORMAL' | 'WARNING' | 'CRITICAL_ANOMALY';
  affectedMetric: string;
  provenanceHash: string;
}

export interface RulPredictionProvenance {
  predictionId: string;
  deviceId: string;
  estimatedRulHours: number;
  lowerBoundHours?: number;
  upperBoundHours?: number;
  confidenceInterval?: number;
  confidence?: number;
  computedAtMs?: number;
  predictionTimestamp?: string;
  inputTelemetryDigest?: string;
  inputWindowHash?: string;
  windowSize?: number;
  featureSet?: string[];
  modelVersion?: string;
  modelHash?: string;
  provenanceHash?: string;
}

export interface TelemetryStreamMetrics {
  totalEventsAudited: number;
  clockDriftViolations: number;
  silentDropDetected: boolean;
  calculatedLossRate: number;
}
