const NodeHelper = require("node_helper");
const { PollingCycle } = require("./pollingCycle");
const configFile = require("./configFile");
const basemapService = require("./basemapService");

module.exports = NodeHelper.create({
    start() {
        this.polling = new PollingCycle({ notify: (name, payload) => this.sendSocketNotification(name, payload) });
    },

    stop() {
        this.polling.stop();
    },

    socketNotificationReceived(notification, payload) {
        if (notification === "CONFIG") this.polling.configure(payload);
        else if (notification === "BASEMAP_REQUEST") this._sendBasemap(payload);
        else if (notification === "SETTINGS_LOAD") {
            this.sendSocketNotification("SETTINGS_DATA", configFile.load(configFile.CONFIG_PATH));
        } else if (notification === "SETTINGS_SAVE") {
            const result = configFile.save(configFile.CONFIG_PATH, payload);
            this.sendSocketNotification(result.ok ? "SETTINGS_SAVED" : "SETTINGS_ERROR", result);
        }
    },

    async _sendBasemap(bbox) {
        try {
            this.sendSocketNotification("BASEMAP_DATA", await basemapService.getBasemap(bbox));
        } catch (e) {
            console.warn("[MMM-TrafficGlance] basemap unavailable:", e.message);
            this.sendSocketNotification("BASEMAP_ERROR", { message: e.message });
        }
    }
});
