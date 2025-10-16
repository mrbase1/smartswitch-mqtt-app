// App.js - Smart Switch Controller React Native App
import React, { useState, useEffect, useRef } from 'react';
import {
  StyleSheet,
  View,
  Text,
  TouchableOpacity,
  TextInput,
  ScrollView,
  Alert,
  StatusBar,
  ActivityIndicator,
  Animated,
  Dimensions,
} from 'react-native';

// AsyncStorage was moved out of react-native core. Use community package.
import AsyncStorage from '@react-native-async-storage/async-storage';
import Paho from 'paho-mqtt';

const { width } = Dimensions.get('window');

export default function App() {
  // Connection state with empty defaults - user must enter
  const [brokerIP, setBrokerIP] = useState('');
  const [brokerPort, setBrokerPort] = useState('9001');
  const [connected, setConnected] = useState(false);
  const [connecting, setConnecting] = useState(false);
  
  // Switch state
  const [switchState, setSwitchState] = useState('OFF');
  const [timerActive, setTimerActive] = useState(false);
  const [timerRemaining, setTimerRemaining] = useState(0);
  const [autoControl, setAutoControl] = useState(false);
  
  // Tank state
  const [waterLevel, setWaterLevel] = useState(0);
  const [waterPercentage, setWaterPercentage] = useState(0);
  const [waterVolume, setWaterVolume] = useState(0);
  const [tankStatus, setTankStatus] = useState('NORMAL');
  
  // UI state
  const [currentTab, setCurrentTab] = useState('control'); // control, monitor, config
  const [customTimer, setCustomTimer] = useState('');
  const [logs, setLogs] = useState<Array<{time: string; msg: string}>>([]);
  
  // MQTT client
  const mqttClient = useRef<any>(null);
  
  // Animation
  const tankFillAnim = useRef(new Animated.Value(0)).current;
  const pulseAnim = useRef(new Animated.Value(1)).current;
  
  // Load saved connection settings on app start
  useEffect(() => {
    loadConnectionSettings();
  }, []);
  
  // Save connection settings
  const saveConnectionSettings = async () => {
    try {
      await AsyncStorage.setItem('mqtt_broker_ip', brokerIP);
      await AsyncStorage.setItem('mqtt_broker_port', brokerPort);
      addLog('Connection settings saved');
    } catch (error) {
      console.error('Error saving settings:', error);
    }
  };
  
  // Load connection settings
  const loadConnectionSettings = async () => {
    try {
      const savedIP = await AsyncStorage.getItem('mqtt_broker_ip');
      const savedPort = await AsyncStorage.getItem('mqtt_broker_port');
      
      if (savedIP) {
        setBrokerIP(savedIP);
        addLog('Loaded saved IP: ' + savedIP);
      }
      if (savedPort) {
        setBrokerPort(savedPort);
      }
    } catch (error) {
      console.error('Error loading settings:', error);
    }
  };
  
  // Clear saved settings
  const clearConnectionSettings = async () => {
    try {
      await AsyncStorage.removeItem('mqtt_broker_ip');
      await AsyncStorage.removeItem('mqtt_broker_port');
      setBrokerIP('');
      setBrokerPort('9001');
      addLog('Connection settings cleared');
      Alert.alert('Success', 'Connection settings cleared');
    } catch (error) {
      console.error('Error clearing settings:', error);
    }
  };
  
  // Pulse animation for connected status
  useEffect(() => {
    if (connected) {
      Animated.loop(
        Animated.sequence([
          Animated.timing(pulseAnim, {
            toValue: 1.2,
            duration: 1000,
            useNativeDriver: true,
          }),
          Animated.timing(pulseAnim, {
            toValue: 1,
            duration: 1000,
            useNativeDriver: true,
          }),
        ])
      ).start();
    } else {
      pulseAnim.setValue(1);
    }
  }, [connected]);
  
  // Tank fill animation
  useEffect(() => {
    Animated.timing(tankFillAnim, {
      toValue: waterPercentage,
      duration: 500,
      useNativeDriver: false,
    }).start();
  }, [waterPercentage]);
  
  const addLog = (message: string) => {
    const timestamp = new Date().toLocaleTimeString();
    setLogs(prev => [{time: timestamp, msg: message}, ...prev.slice(0, 49)]);
  };
  
  const connectMQTT = () => {
    if (!brokerIP || !brokerIP.trim()) {
      Alert.alert('Error', 'Please enter broker IP address');
      return;
    }
    
    if (!brokerPort || !brokerPort.trim()) {
      Alert.alert('Error', 'Please enter broker port');
      return;
    }
    
    // Validate IP format (basic check)
    const ipPattern = /^(\d{1,3}\.){3}\d{1,3}$/;
    if (!ipPattern.test(brokerIP.trim())) {
      Alert.alert(
        'Invalid IP',
        'Please enter a valid IP address (e.g., 192.168.1.100)'
      );
      return;
    }
    
    // Save settings before connecting
    saveConnectionSettings();
    
    setConnecting(true);
    addLog(`Connecting to ${brokerIP}:${brokerPort}...`);
    
    const clientId = 'SmartSwitchRN_' + Math.random().toString(16).substr(2, 8);
    const client = new Paho.Client(brokerIP, parseInt(brokerPort), clientId);
    
    client.onConnectionLost = (response: any) => {
      if (response?.errorCode !== 0) {
        addLog('Connection lost: ' + response?.errorMessage);
        setConnected(false);
        setConnecting(false);
      }
    };
    
    client.onMessageArrived = (message: any) => {
      try {
        const data = JSON.parse(message.payloadString);
        
        if (message.destinationName.includes('status')) {
          setSwitchState(data.state || 'OFF');
          setTimerActive(data.timer_active || false);
          setTimerRemaining(data.timer_remaining || 0);
          setAutoControl(data.auto_control || false);
          addLog(`Switch: ${data.state}`);
        } else if (message.destinationName.includes('tank')) {
          setWaterLevel(data.waterLevel || 0);
          setWaterPercentage(data.percentage || 0);
          setWaterVolume(data.volume || 0);
          setTankStatus(data.status || 'NORMAL');
          addLog(`Tank: ${data.percentage?.toFixed(1)}% - ${data.status}`);
        }
      } catch (error) {
        const msg = (error as any)?.message || String(error);
        addLog('Error parsing message: ' + msg);
      }
    };
    
    client.connect({
      onSuccess: () => {
        addLog('✓ Connected to MQTT broker');
        setConnected(true);
        setConnecting(false);
        
        client.subscribe('smartswitch/status');
        client.subscribe('smartswitch/tank');
        client.subscribe('smartswitch/config');
        
        addLog('Subscribed to topics');
        
        // Request current status
        setTimeout(() => {
          sendCommand('REFRESH', null, client);
        }, 500);
      },
      onFailure: (error: any) => {
        const msg = error?.errorMessage || String(error);
        addLog('✗ Connection failed: ' + msg);
        setConnected(false);
        setConnecting(false);
        Alert.alert('Connection Failed', msg);
      },
      useSSL: false,
      timeout: 10,
    });
    
    mqttClient.current = client;
  };
  
  const disconnect = () => {
    const client = mqttClient.current as any;
    if (client && connected) {
      client.disconnect?.();
      setConnected(false);
      addLog('Disconnected');
    }
  };
  
  const sendCommand = (command: string, timer: number | null = null, client: any = null) => {
    const mqtt = client || mqttClient.current;
    
    if (!mqtt || !connected) {
      Alert.alert('Not Connected', 'Please connect to MQTT broker first');
      return;
    }
    
    const payload: any = { command };
    if (timer !== null) {
      payload.timer = timer;
    }
    
    const message = new Paho.Message(JSON.stringify(payload));
    message.destinationName = 'smartswitch/command';
    mqtt.send(message);
    
    addLog(`Sent: ${command}${timer ? ` (${timer}s)` : ''}`);
  };
  
  const startWithTimer = () => {
    const seconds = parseInt(customTimer);
    if (isNaN(seconds) || seconds <= 0) {
      Alert.alert('Invalid Timer', 'Please enter a valid number of seconds');
      return;
    }
    sendCommand('ON', seconds);
    setCustomTimer('');
  };
  
  const formatTime = (seconds: number) => {
    const h = Math.floor(seconds / 3600);
    const m = Math.floor((seconds % 3600) / 60);
    const s = seconds % 60;
    
    if (h > 0) return `${h}h ${m}m ${s}s`;
    if (m > 0) return `${m}m ${s}s`;
    return `${s}s`;
  };
  
  const getStatusColor = () => {
    if (tankStatus === 'FULL') return '#27ae60';
    if (tankStatus === 'EMPTY') return '#e74c3c';
    return '#3498db';
  };
  
  // Connection Screen
  const ConnectionScreen = () => (
    <View style={styles.container}>
      <View style={styles.header}>
        <Text style={styles.title}>💧 Smart Switch</Text>
        <Text style={styles.subtitle}>Water Tank Controller</Text>
      </View>
      
      <ScrollView contentContainerStyle={styles.scrollContent}>
        <View style={styles.connectionCard}>
          <Text style={styles.sectionTitle}>MQTT Broker Configuration</Text>
          <Text style={styles.helpText}>
            Enter your Raspberry Pi's IP address and WebSocket port to connect.
          </Text>
          
          <Text style={styles.label}>Raspberry Pi IP Address *</Text>
          <TextInput
            style={styles.input}
            value={brokerIP}
            onChangeText={setBrokerIP}
            placeholder="e.g., 192.168.1.100"
            placeholderTextColor="#999"
            keyboardType="decimal-pad"
            autoCapitalize="none"
            autoCorrect={false}
          />
          
          <Text style={styles.label}>WebSocket Port *</Text>
          <TextInput
            style={styles.input}
            value={brokerPort}
            onChangeText={setBrokerPort}
            placeholder="9001"
            placeholderTextColor="#999"
            keyboardType="number-pad"
          />
          
          <View style={styles.helpBox}>
            <Text style={styles.helpBoxTitle}>💡 Quick Tips:</Text>
            <Text style={styles.helpBoxText}>
              • Find your Pi's IP: Run 'hostname -I' on Raspberry Pi{'\n'}
              • Default port: 9001 for WebSocket{'\n'}
              • Ensure both devices are on the same WiFi network{'\n'}
              • Make sure Mosquitto broker is running on Pi
            </Text>
          </View>
          
          <TouchableOpacity
            style={[styles.button, styles.buttonPrimary, 
              (!brokerIP.trim() || connecting) && styles.buttonDisabled
            ]}
            onPress={connectMQTT}
            disabled={!brokerIP.trim() || connecting}
          >
            {connecting ? (
              <ActivityIndicator color="#fff" />
            ) : (
              <Text style={styles.buttonText}>Connect to Broker</Text>
            )}
          </TouchableOpacity>
          
          {brokerIP && (
            <TouchableOpacity
              style={[styles.button, styles.buttonSecondary]}
              onPress={clearConnectionSettings}
            >
              <Text style={styles.buttonSecondaryText}>Clear Saved Settings</Text>
            </TouchableOpacity>
          )}
          
          {logs.length > 0 && (
            <View style={styles.logPreview}>
              <Text style={styles.logPreviewTitle}>Connection Log:</Text>
                  {logs.slice(0, 3).map((log, index) => (
                <Text key={index} style={styles.logText}>
                  [{log.time}] {log.msg}
                </Text>
              ))}
            </View>
          )}
        </View>
        
        {/* Connection Examples */}
        <View style={styles.examplesCard}>
          <Text style={styles.examplesTitle}>📋 Example Configurations</Text>
          
          <TouchableOpacity 
            style={styles.exampleItem}
            onPress={() => {
              setBrokerIP('192.168.1.100');
              setBrokerPort('9001');
            }}
          >
            <Text style={styles.exampleLabel}>Home Network (Example)</Text>
            <Text style={styles.exampleValue}>192.168.1.100:9001</Text>
          </TouchableOpacity>
          
          <TouchableOpacity 
            style={styles.exampleItem}
            onPress={() => {
              setBrokerIP('10.0.0.100');
              setBrokerPort('9001');
            }}
          >
            <Text style={styles.exampleLabel}>Alternative Network</Text>
            <Text style={styles.exampleValue}>10.0.0.100:9001</Text>
          </TouchableOpacity>
          
          <Text style={styles.exampleNote}>
            Tap an example to use it, then click Connect.
          </Text>
        </View>
      </ScrollView>
    </View>
  );
  
  // Control Tab
  const ControlTab = () => (
    <ScrollView style={styles.tabContent}>
      {/* Switch Status */}
      <View style={[styles.card, styles.statusCard, {
        backgroundColor: switchState === 'ON' ? '#27ae60' : '#e74c3c'
      }]}>
        <Text style={styles.statusText}>{switchState}</Text>
        <Text style={styles.statusSubtext}>
          {autoControl ? '🤖 Auto Control ON' : 'Manual Control'}
        </Text>
      </View>
      
      {/* Control Buttons */}
      <View style={styles.card}>
        <Text style={styles.cardTitle}>Switch Control</Text>
        <View style={styles.buttonRow}>
          <TouchableOpacity
            style={[styles.button, styles.buttonSuccess, {flex: 1, marginRight: 5}]}
            onPress={() => sendCommand('ON')}
          >
            <Text style={styles.buttonText}>Turn ON</Text>
          </TouchableOpacity>
          
          <TouchableOpacity
            style={[styles.button, styles.buttonDanger, {flex: 1, marginLeft: 5}]}
            onPress={() => sendCommand('OFF')}
          >
            <Text style={styles.buttonText}>Turn OFF</Text>
          </TouchableOpacity>
        </View>
      </View>
      
      {/* Timer */}
      <View style={styles.card}>
        <Text style={styles.cardTitle}>⏱️ Timer Control</Text>
        
        {timerActive && (
          <View style={styles.timerDisplay}>
            <Text style={styles.timerText}>{formatTime(timerRemaining)}</Text>
            <Text style={styles.timerLabel}>remaining</Text>
          </View>
        )}
        
        <View style={styles.timerRow}>
          <TextInput
            style={[styles.input, {flex: 1, marginRight: 10}]}
            value={customTimer}
            onChangeText={setCustomTimer}
            placeholder="Seconds"
            placeholderTextColor="#999"
            keyboardType="numeric"
          />
          <TouchableOpacity
            style={[styles.button, styles.buttonPrimary]}
            onPress={startWithTimer}
          >
            <Text style={styles.buttonText}>Start</Text>
          </TouchableOpacity>
        </View>
        
        <Text style={styles.presetLabel}>Quick Timers:</Text>
        <View style={styles.presetGrid}>
          {[
            {label: '5 min', value: 300},
            {label: '10 min', value: 600},
            {label: '15 min', value: 900},
            {label: '30 min', value: 1800},
            {label: '1 hour', value: 3600},
            {label: '2 hours', value: 7200},
          ].map(preset => (
            <TouchableOpacity
              key={preset.value}
              style={styles.presetButton}
              onPress={() => sendCommand('ON', preset.value)}
            >
              <Text style={styles.presetButtonText}>{preset.label}</Text>
            </TouchableOpacity>
          ))}
        </View>
      </View>
    </ScrollView>
  );
  
  // Monitor Tab
  const MonitorTab = () => {
    const tankHeight = tankFillAnim.interpolate({
      inputRange: [0, 100],
      outputRange: ['0%', '100%'],
    });
    
    return (
      <ScrollView style={styles.tabContent}>
        {/* Tank Visual */}
        <View style={styles.card}>
          <Text style={styles.cardTitle}>Water Tank Status</Text>
          
          <View style={styles.tankContainer}>
            <View style={styles.tankBorder}>
              <Animated.View
                style={[
                  styles.tankWater,
                  { height: tankHeight, backgroundColor: getStatusColor() }
                ]}
              >
                <Text style={styles.tankPercentage}>
                  {waterPercentage.toFixed(1)}%
                </Text>
              </Animated.View>
            </View>
          </View>
          
          <View style={styles.tankInfo}>
            <View style={styles.infoRow}>
              <Text style={styles.infoLabel}>Water Level:</Text>
              <Text style={styles.infoValue}>{waterLevel.toFixed(1)} cm</Text>
            </View>
            
            <View style={styles.infoRow}>
              <Text style={styles.infoLabel}>Fill Percentage:</Text>
              <Text style={styles.infoValue}>{waterPercentage.toFixed(1)}%</Text>
            </View>
            
            <View style={styles.infoRow}>
              <Text style={styles.infoLabel}>Volume:</Text>
              <Text style={styles.infoValue}>
                {waterVolume >= 1000
                  ? `${(waterVolume / 1000).toFixed(2)} m³`
                  : `${waterVolume.toFixed(0)} L`
                }
              </Text>
            </View>
            
            <View style={styles.infoRow}>
              <Text style={styles.infoLabel}>Status:</Text>
              <View style={[styles.statusBadge, {backgroundColor: getStatusColor()}]}>
                <Text style={styles.statusBadgeText}>{tankStatus}</Text>
              </View>
            </View>
          </View>
          
          <TouchableOpacity
            style={[styles.button, styles.buttonPrimary]}
            onPress={() => sendCommand('REFRESH')}
          >
            <Text style={styles.buttonText}>🔄 Refresh Data</Text>
          </TouchableOpacity>
        </View>
        
        {/* Activity Log */}
        <View style={styles.card}>
          <Text style={styles.cardTitle}>Activity Log</Text>
          <View style={styles.logContainer}>
            {logs.slice(0, 10).map((log, index) => (
              <Text key={index} style={styles.logEntry}>
                [{log.time}] {log.msg}
              </Text>
            ))}
          </View>
        </View>
      </ScrollView>
    );
  };
  
  // Config Tab
  const ConfigTab = () => (
    <ScrollView style={styles.tabContent}>
      <View style={styles.card}>
        <Text style={styles.cardTitle}>Connection Settings</Text>
        
        <View style={styles.configRow}>
          <Text style={styles.label}>Broker IP:</Text>
          <Text style={styles.value}>{brokerIP}</Text>
        </View>
        
        <View style={styles.configRow}>
          <Text style={styles.label}>Port:</Text>
          <Text style={styles.value}>{brokerPort}</Text>
        </View>
        
        <View style={styles.configRow}>
          <Text style={styles.label}>Status:</Text>
          <Animated.View style={{transform: [{scale: pulseAnim}]}}>
            <Text style={[styles.value, {color: connected ? '#27ae60' : '#e74c3c'}]}>
              {connected ? '● Connected' : '● Disconnected'}
            </Text>
          </Animated.View>
        </View>
        
        <TouchableOpacity
          style={[styles.button, styles.buttonDanger, {marginTop: 20}]}
          onPress={() => {
            Alert.alert(
              'Disconnect',
              'Are you sure you want to disconnect?',
              [
                {text: 'Cancel', style: 'cancel'},
                {text: 'Disconnect', onPress: disconnect, style: 'destructive'}
              ]
            );
          }}
          disabled={!connected}
        >
          <Text style={styles.buttonText}>Disconnect from Broker</Text>
        </TouchableOpacity>
      </View>
      
      <View style={styles.card}>
        <Text style={styles.cardTitle}>Change Connection</Text>
        <Text style={styles.helpText}>
          To connect to a different broker, disconnect and re-enter the connection details.
        </Text>
        
        <Text style={styles.label}>New Broker IP</Text>
        <TextInput
          style={styles.input}
          value={brokerIP}
          onChangeText={setBrokerIP}
          placeholder="192.168.1.100"
          placeholderTextColor="#999"
          keyboardType="decimal-pad"
          editable={!connected}
        />
        
        <Text style={styles.label}>New Port</Text>
        <TextInput
          style={styles.input}
          value={brokerPort}
          onChangeText={setBrokerPort}
          placeholder="9001"
          placeholderTextColor="#999"
          keyboardType="number-pad"
          editable={!connected}
        />
        
        {!connected && (
          <>
            <TouchableOpacity
              style={[styles.button, styles.buttonPrimary]}
              onPress={() => {
                saveConnectionSettings();
                Alert.alert('Saved', 'Connection settings saved. Click Connect to use them.');
              }}
            >
              <Text style={styles.buttonText}>Save Settings</Text>
            </TouchableOpacity>
            
            <TouchableOpacity
              style={[styles.button, styles.buttonSecondary]}
              onPress={clearConnectionSettings}
            >
              <Text style={styles.buttonSecondaryText}>Clear Saved Settings</Text>
            </TouchableOpacity>
          </>
        )}
        
        {connected && (
          <Text style={styles.infoText}>
            💡 Disconnect first to change connection settings
          </Text>
        )}
      </View>
      
      <View style={styles.card}>
        <Text style={styles.cardTitle}>Network Information</Text>
        
        <View style={styles.networkInfo}>
          <Text style={styles.networkLabel}>📡 WiFi Status</Text>
          <Text style={styles.networkValue}>
            {connected ? 'Connected to broker' : 'Not connected'}
          </Text>
        </View>
        
        <View style={styles.networkInfo}>
          <Text style={styles.networkLabel}>🔗 MQTT Topics</Text>
          <Text style={styles.networkCode}>smartswitch/command</Text>
          <Text style={styles.networkCode}>smartswitch/status</Text>
          <Text style={styles.networkCode}>smartswitch/tank</Text>
          <Text style={styles.networkCode}>smartswitch/config</Text>
        </View>
      </View>
      
      <View style={styles.card}>
        <Text style={styles.cardTitle}>Troubleshooting</Text>
        <Text style={styles.helpText}>
          <Text style={styles.bold}>Can't connect?{'\n'}</Text>
          • Verify Raspberry Pi IP with: hostname -I{'\n'}
          • Ensure Mosquitto is running: sudo systemctl status mosquitto{'\n'}
          • Check WebSocket port 9001 is enabled in Mosquitto config{'\n'}
          • Make sure phone and Pi are on same WiFi network{'\n'}
          • Try pinging the Pi from your phone{'\n\n'}
          
          <Text style={styles.bold}>Connection drops?{'\n'}</Text>
          • Check WiFi signal strength{'\n'}
          • Verify broker didn't restart{'\n'}
          • Increase MQTT keepalive timeout{'\n'}
        </Text>
      </View>
      
      <View style={styles.card}>
        <Text style={styles.cardTitle}>About</Text>
        <Text style={styles.aboutText}>
          Smart Switch Controller v2.0{'\n'}
          Water Tank Monitoring System{'\n\n'}
          
          <Text style={styles.bold}>Features:{'\n'}</Text>
          • Configurable MQTT broker connection{'\n'}
          • Remote switch control{'\n'}
          • Timer functionality{'\n'}
          • Water level monitoring{'\n'}
          • Automatic control{'\n'}
          • Real-time updates{'\n'}
          • Connection persistence{'\n\n'}
          
          <Text style={styles.bold}>Platform:</Text> React Native{'\n'}
          <Text style={styles.bold}>Protocol:</Text> MQTT over WebSocket
        </Text>
      </View>
    </ScrollView>
  );
  
  // Main render
  if (!connected && !connecting) {
    return <ConnectionScreen />;
  }
  
  return (
    <View style={styles.container}>
      <StatusBar barStyle="light-content" backgroundColor="#667eea" />
      
      {/* Header */}
      <View style={styles.connectedHeader}>
        <Text style={styles.connectedTitle}>Smart Switch</Text>
        <Animated.View style={{transform: [{scale: pulseAnim}]}}>
          <Text style={styles.connectedStatus}>● Connected</Text>
        </Animated.View>
      </View>
      
      {/* Tabs */}
      <View style={styles.tabs}>
        <TouchableOpacity
          style={[styles.tab, currentTab === 'control' && styles.tabActive]}
          onPress={() => setCurrentTab('control')}
        >
          <Text style={[styles.tabText, currentTab === 'control' && styles.tabTextActive]}>
            Control
          </Text>
        </TouchableOpacity>
        
        <TouchableOpacity
          style={[styles.tab, currentTab === 'monitor' && styles.tabActive]}
          onPress={() => setCurrentTab('monitor')}
        >
          <Text style={[styles.tabText, currentTab === 'monitor' && styles.tabTextActive]}>
            Monitor
          </Text>
        </TouchableOpacity>
        
        <TouchableOpacity
          style={[styles.tab, currentTab === 'config' && styles.tabActive]}
          onPress={() => setCurrentTab('config')}
        >
          <Text style={[styles.tabText, currentTab === 'config' && styles.tabTextActive]}>
            Settings
          </Text>
        </TouchableOpacity>
      </View>
      
      {/* Tab Content */}
      {currentTab === 'control' && <ControlTab />}
      {currentTab === 'monitor' && <MonitorTab />}
      {currentTab === 'config' && <ConfigTab />}
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: '#f5f6fa',
  },
  header: {
    backgroundColor: '#667eea',
    padding: 40,
    paddingTop: 60,
    alignItems: 'center',
  },
  title: {
    fontSize: 32,
    fontWeight: 'bold',
    color: '#fff',
    marginBottom: 5,
  },
  subtitle: {
    fontSize: 16,
    color: '#fff',
    opacity: 0.9,
  },
  connectionCard: {
    margin: 20,
    padding: 20,
    backgroundColor: '#fff',
    borderRadius: 15,
    shadowColor: '#000',
    shadowOffset: {width: 0, height: 2},
    shadowOpacity: 0.1,
    shadowRadius: 8,
    elevation: 5,
  },
  scrollContent: {
    paddingBottom: 30,
  },
  sectionTitle: {
    fontSize: 20,
    fontWeight: 'bold',
    color: '#333',
    marginBottom: 10,
  },
  helpText: {
    fontSize: 14,
    color: '#666',
    marginBottom: 20,
    lineHeight: 20,
  },
  helpBox: {
    backgroundColor: '#e3f2fd',
    padding: 15,
    borderRadius: 10,
    marginVertical: 15,
    borderLeftWidth: 4,
    borderLeftColor: '#2196f3',
  },
  helpBoxTitle: {
    fontSize: 14,
    fontWeight: 'bold',
    color: '#1976d2',
    marginBottom: 8,
  },
  helpBoxText: {
    fontSize: 13,
    color: '#555',
    lineHeight: 20,
  },
  examplesCard: {
    margin: 20,
    marginTop: 0,
    padding: 20,
    backgroundColor: '#fff',
    borderRadius: 15,
    shadowColor: '#000',
    shadowOffset: {width: 0, height: 2},
    shadowOpacity: 0.1,
    shadowRadius: 8,
    elevation: 5,
  },
  examplesTitle: {
    fontSize: 16,
    fontWeight: 'bold',
    color: '#333',
    marginBottom: 15,
  },
  exampleItem: {
    backgroundColor: '#f8f9fa',
    padding: 15,
    borderRadius: 10,
    marginBottom: 10,
    borderWidth: 1,
    borderColor: '#e0e0e0',
  },
  exampleLabel: {
    fontSize: 12,
    color: '#666',
    marginBottom: 5,
  },
  exampleValue: {
    fontSize: 16,
    fontWeight: '600',
    color: '#667eea',
  },
  exampleNote: {
    fontSize: 12,
    color: '#999',
    fontStyle: 'italic',
    marginTop: 10,
    textAlign: 'center',
  },
  logPreview: {
    marginTop: 20,
    padding: 15,
    backgroundColor: '#f8f9fa',
    borderRadius: 8,
    borderWidth: 1,
    borderColor: '#e0e0e0',
  },
  logText: {
    fontSize: 12,
    color: '#666',
    fontFamily: 'monospace',
    marginBottom: 4,
  },
  logPreviewTitle: {
    fontSize: 12,
    fontWeight: '600',
    color: '#666',
    marginBottom: 8,
  },
  buttonSecondary: {
    backgroundColor: '#fff',
    borderWidth: 2,
    borderColor: '#667eea',
  },
  buttonSecondaryText: {
    color: '#667eea',
    fontSize: 16,
    fontWeight: '600',
  },
  buttonDisabled: {
    backgroundColor: '#ccc',
    opacity: 0.6,
  },
  configRow: {
    marginBottom: 15,
    paddingBottom: 15,
    borderBottomWidth: 1,
    borderBottomColor: '#f0f0f0',
  },
  networkInfo: {
    marginBottom: 20,
    padding: 15,
    backgroundColor: '#f8f9fa',
    borderRadius: 8,
  },
  networkLabel: {
    fontSize: 14,
    fontWeight: '600',
    color: '#666',
    marginBottom: 8,
  },
  networkValue: {
    fontSize: 14,
    color: '#333',
  },
  networkCode: {
    fontSize: 12,
    fontFamily: 'monospace',
    color: '#667eea',
    backgroundColor: '#fff',
    padding: 5,
    borderRadius: 4,
    marginTop: 5,
  },
  infoText: {
    marginTop: 15,
    fontSize: 14,
    color: '#666',
    textAlign: 'center',
    fontStyle: 'italic',
  },
  bold: {
    fontWeight: 'bold',
  },
  label: {
    fontSize: 14,
    fontWeight: '600',
    color: '#666',
    marginBottom: 8,
    marginTop: 15,
  },
  input: {
    backgroundColor: '#f8f9fa',
    borderRadius: 10,
    padding: 15,
    fontSize: 16,
    color: '#333',
    borderWidth: 1,
    borderColor: '#e0e0e0',
  },
  button: {
    padding: 15,
    borderRadius: 10,
    alignItems: 'center',
    justifyContent: 'center',
    marginTop: 15,
  },
  buttonPrimary: {
    backgroundColor: '#667eea',
  },
  buttonSuccess: {
    backgroundColor: '#27ae60',
  },
  buttonDanger: {
    backgroundColor: '#e74c3c',
  },
  buttonText: {
    color: '#fff',
    fontSize: 16,
    fontWeight: '600',
  },
  // logPreview and logText already defined earlier
  connectedHeader: {
    backgroundColor: '#667eea',
    padding: 20,
    paddingTop: 50,
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
  },
  connectedTitle: {
    fontSize: 24,
    fontWeight: 'bold',
    color: '#fff',
  },
  connectedStatus: {
    fontSize: 14,
    color: '#fff',
    fontWeight: '600',
  },
  tabs: {
    flexDirection: 'row',
    backgroundColor: '#fff',
    borderBottomWidth: 1,
    borderBottomColor: '#e0e0e0',
  },
  tab: {
    flex: 1,
    padding: 15,
    alignItems: 'center',
  },
  tabActive: {
    borderBottomWidth: 3,
    borderBottomColor: '#667eea',
  },
  tabText: {
    fontSize: 14,
    fontWeight: '600',
    color: '#999',
  },
  tabTextActive: {
    color: '#667eea',
  },
  tabContent: {
    flex: 1,
  },
  card: {
    margin: 15,
    padding: 20,
    backgroundColor: '#fff',
    borderRadius: 15,
    shadowColor: '#000',
    shadowOffset: {width: 0, height: 2},
    shadowOpacity: 0.1,
    shadowRadius: 8,
    elevation: 3,
  },
  statusCard: {
    alignItems: 'center',
    padding: 40,
  },
  statusText: {
    fontSize: 48,
    fontWeight: 'bold',
    color: '#fff',
  },
  statusSubtext: {
    fontSize: 16,
    color: '#fff',
    marginTop: 10,
    opacity: 0.9,
  },
  cardTitle: {
    fontSize: 18,
    fontWeight: 'bold',
    color: '#333',
    marginBottom: 15,
  },
  buttonRow: {
    flexDirection: 'row',
  },
  timerDisplay: {
    alignItems: 'center',
    padding: 20,
    backgroundColor: '#f8f9fa',
    borderRadius: 10,
    marginBottom: 15,
  },
  timerText: {
    fontSize: 36,
    fontWeight: 'bold',
    color: '#667eea',
  },
  timerLabel: {
    fontSize: 14,
    color: '#666',
    marginTop: 5,
  },
  timerRow: {
    flexDirection: 'row',
    alignItems: 'center',
    marginBottom: 15,
  },
  presetLabel: {
    fontSize: 14,
    fontWeight: '600',
    color: '#666',
    marginTop: 10,
    marginBottom: 10,
  },
  presetGrid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    justifyContent: 'space-between',
  },
  presetButton: {
    width: '48%',
    padding: 12,
    backgroundColor: '#f8f9fa',
    borderRadius: 10,
    borderWidth: 2,
    borderColor: '#667eea',
    alignItems: 'center',
    marginBottom: 10,
  },
  presetButtonText: {
    color: '#667eea',
    fontWeight: '600',
    fontSize: 14,
  },
  tankContainer: {
    alignItems: 'center',
    marginVertical: 20,
  },
  tankBorder: {
    width: 150,
    height: 250,
    borderWidth: 3,
    borderColor: '#2c3e50',
    borderRadius: 10,
    overflow: 'hidden',
    justifyContent: 'flex-end',
  },
  tankWater: {
    width: '100%',
    justifyContent: 'center',
    alignItems: 'center',
  },
  tankPercentage: {
    fontSize: 24,
    fontWeight: 'bold',
    color: '#fff',
  },
  tankInfo: {
    marginTop: 20,
  },
  infoRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: 12,
    paddingBottom: 12,
    borderBottomWidth: 1,
    borderBottomColor: '#f0f0f0',
  },
  infoLabel: {
    fontSize: 14,
    color: '#666',
  },
  infoValue: {
    fontSize: 16,
    fontWeight: '600',
    color: '#333',
  },
  statusBadge: {
    paddingHorizontal: 12,
    paddingVertical: 6,
    borderRadius: 15,
  },
  statusBadgeText: {
    color: '#fff',
    fontWeight: '600',
    fontSize: 12,
  },
  logContainer: {
    backgroundColor: '#f8f9fa',
    padding: 10,
    borderRadius: 8,
    maxHeight: 200,
  },
  logEntry: {
    fontSize: 11,
    color: '#666',
    fontFamily: 'monospace',
    marginBottom: 5,
  },
  value: {
    fontSize: 16,
    color: '#333',
    marginBottom: 10,
  },
  aboutText: {
    fontSize: 14,
    color: '#666',
    lineHeight: 22,
  },
});